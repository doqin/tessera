/** @jest-environment node */
import { MAX_HISTORY_MESSAGES } from "./contextWindow";
import { MAX_TOOL_ROUNDS } from "./toolRounds";
import { MAX_PROMPT_LENGTH, handleChatRequest, handleOptions } from "./groqProxy";

const post = (body: unknown) =>
  new Request("http://localhost/api/chat", {
    method: "POST",
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

describe("groqProxy", () => {
  const fetchMock = jest.fn();
  const env = { ...process.env };

  beforeEach(() => {
    jest.spyOn(console, "error").mockImplementation(() => undefined);
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
    process.env = { ...env, GROQ_API_KEY: "test-key" };
    delete process.env.GROQ_MODEL;
    delete process.env.CHAT_ALLOWED_ORIGIN;
  });
  afterAll(() => {
    process.env = env;
  });

  it("answers CORS preflight", () => {
    const res = handleOptions();
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-headers")).toBe("content-type");
  });

  it("uses CHAT_ALLOWED_ORIGIN when set", async () => {
    process.env.CHAT_ALLOWED_ORIGIN = "https://shell.example";
    expect(handleOptions().headers.get("access-control-allow-origin")).toBe(
      "https://shell.example",
    );
  });

  it("returns 500 when the API key is missing", async () => {
    delete process.env.GROQ_API_KEY;
    const res = await handleChatRequest(post({ prompt: "hi" }));
    expect(res.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["invalid JSON", "{nope"],
    ["missing prompt", {}],
    ["blank prompt", { prompt: "  " }],
    ["non-string prompt", { prompt: 5 }],
    ["too-long prompt", { prompt: "a".repeat(MAX_PROMPT_LENGTH + 1) }],
    ["non-array history", { prompt: "hi", history: "x" }],
    ["history with a system role", { prompt: "hi", history: [{ role: "system", content: "x" }] }],
    ["non-array toolRounds", { prompt: "hi", toolRounds: "x" }],
    ["toolRounds with no calls", { prompt: "hi", toolRounds: [{ content: "", calls: [] }] }],
    [
      "toolRounds call without an id",
      {
        prompt: "hi",
        toolRounds: [{ content: "", calls: [{ name: "a", arguments: "{}", result: "1" }] }],
      },
    ],
    [
      "too many toolRounds",
      {
        prompt: "hi",
        toolRounds: Array.from({ length: MAX_TOOL_ROUNDS + 1 }, () => ({
          content: "",
          calls: [{ id: "i", name: "a", arguments: "{}", result: "1" }],
        })),
      },
    ],
    [
      "oversized history",
      {
        prompt: "hi",
        history: Array.from({ length: MAX_HISTORY_MESSAGES + 1 }, () => ({
          role: "user",
          content: "a",
        })),
      },
    ],
  ])("returns 400 for %s", async (_name, body) => {
    const res = await handleChatRequest(post(body));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("streams the Groq response through with the key only in the upstream request", async () => {
    fetchMock.mockResolvedValue(new Response("data: hi\n\n", { status: 200 }));
    const res = await handleChatRequest(post({ prompt: "hello" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(await res.text()).toBe("data: hi\n\n");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.groq.com/openai/v1/chat/completions");
    expect(init.headers.authorization).toBe("Bearer test-key");
    expect(JSON.parse(init.body)).toMatchObject({
      stream: true,
      messages: [{ role: "user", content: "hello" }],
      tool_choice: "auto",
    });
    const sentTools = JSON.parse(init.body).tools as { function: { name: string } }[];
    expect(sentTools.map((t) => t.function.name)).toEqual([
      "get_weather",
      "search_wikipedia",
      "get_exchange_rate",
      "get_crypto_price",
      "define_word",
    ]);
  });

  it("sends the history before the new prompt, in order", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 200 }));
    await handleChatRequest(
      post({
        prompt: "và Huế?",
        history: [
          { role: "user", content: "thời tiết Hà Nội?" },
          { role: "assistant", content: "Đã gọi tool get_weather." },
        ],
      }),
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages).toEqual([
      { role: "user", content: "thời tiết Hà Nội?" },
      { role: "assistant", content: "Đã gọi tool get_weather." },
      { role: "user", content: "và Huế?" },
    ]);
  });

  it("treats a missing history as a new conversation", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 200 }));
    await handleChatRequest(post({ prompt: "x" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages).toEqual([
      { role: "user", content: "x" },
    ]);
  });

  it("honours GROQ_MODEL", async () => {
    process.env.GROQ_MODEL = "custom/model";
    fetchMock.mockResolvedValue(new Response("", { status: 200 }));
    await handleChatRequest(post({ prompt: "x" }));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).model).toBe("custom/model");
  });

  it("returns 502 without leaking the upstream body on Groq errors", async () => {
    fetchMock.mockResolvedValue(new Response("secret details", { status: 401 }));
    const res = await handleChatRequest(post({ prompt: "x" }));
    expect(res.status).toBe(502);
    expect(console.error).toHaveBeenCalled();
    expect(await res.text()).not.toContain("secret");
  });

  it("returns 502 when Groq is unreachable", async () => {
    fetchMock.mockRejectedValue(new Error("network"));
    const res = await handleChatRequest(post({ prompt: "x" }));
    expect(res.status).toBe(502);
  });

  describe("toolRounds", () => {
    const round = {
      content: "Để mình tra.",
      calls: [{ id: "c1", name: "define_word", arguments: '{"word":"a"}', result: '{"word":"a"}' }],
    };

    it("appends the assistant tool_calls and tool results after the prompt", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 200 }));
      await handleChatRequest(post({ prompt: "hi", toolRounds: [round] }));
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.messages).toEqual([
        { role: "user", content: "hi" },
        {
          role: "assistant",
          content: "Để mình tra.",
          tool_calls: [
            {
              id: "c1",
              type: "function",
              function: { name: "define_word", arguments: '{"word":"a"}' },
            },
          ],
        },
        { role: "tool", tool_call_id: "c1", content: '{"word":"a"}' },
      ]);
      expect(body.tools).toBeDefined();
    });

    it("sends null content for a tool-only assistant turn", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 200 }));
      await handleChatRequest(post({ prompt: "hi", toolRounds: [{ ...round, content: "" }] }));
      expect(JSON.parse(fetchMock.mock.calls[0][1].body).messages[1].content).toBeNull();
    });

    it("withholds tools once the round budget is spent so the model must answer in text", async () => {
      fetchMock.mockResolvedValue(new Response("", { status: 200 }));
      await handleChatRequest(
        post({ prompt: "hi", toolRounds: Array.from({ length: MAX_TOOL_ROUNDS }, () => round) }),
      );
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.tools).toBeUndefined();
      expect(body.tool_choice).toBeUndefined();
    });
  });
});
