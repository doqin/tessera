/** @jest-environment node */
import { ChatTimeoutError, sendPrompt } from "./chatService";
import { MAX_TOOL_RESULT_CHARS, MAX_TOOL_ROUNDS } from "./toolRounds";

function sseResponse(chunks: string[], init: ResponseInit = { status: 200 }): Response {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
      controller.close();
    },
  });
  return new Response(body, init);
}

const DONE = "data: [DONE]\n\n";
const delta = (content: string | null) =>
  `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;

describe("chatService.sendPrompt", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("posts the prompt to the chat API", async () => {
    fetchMock.mockResolvedValue(sseResponse(["data: [DONE]\n\n"]));
    await sendPrompt("xin chào");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/api\/chat$/);
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({ prompt: "xin chào" });
  });

  it("sends the conversation history along with the prompt", async () => {
    fetchMock.mockResolvedValue(sseResponse([DONE]));
    const history = [
      { role: "user" as const, content: "a" },
      { role: "assistant" as const, content: "b" },
    ];
    await sendPrompt("c", { history });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ prompt: "c", history });
  });

  it("accumulates streamed deltas into the final agent message and reports each chunk", async () => {
    fetchMock.mockResolvedValue(
      sseResponse([delta("Xin "), delta("chào"), delta(null), "data: [DONE]\n\n"]),
    );
    const onDelta = jest.fn();
    const { message } = await sendPrompt("hi", { onDelta });
    expect(onDelta.mock.calls).toEqual([["Xin "], ["chào"]]);
    expect(message).toMatchObject({ role: "agent", status: "sent", content: "Xin chào" });
  });

  it("handles SSE lines split across network chunks and ignores malformed lines", async () => {
    const line = delta("ok");
    fetchMock.mockResolvedValue(
      sseResponse([line.slice(0, 15), line.slice(15), ": keep-alive\n", "data: {broken\n\n", DONE]),
    );
    const { message } = await sendPrompt("hi");
    expect(message.content).toBe("ok");
  });

  it("flushes a final line that has no trailing newline", async () => {
    fetchMock.mockResolvedValue(sseResponse([delta("a"), DONE.trim()]));
    const { message } = await sendPrompt("hi");
    expect(message.content).toBe("a");
  });

  it("rejects when the API responds with an error status", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 502 }));
    await expect(sendPrompt("hi")).rejects.toThrow("502");
  });

  it("shows the proxy's error message when it gives one", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "Groq API lỗi (429)." }), { status: 502 }),
    );
    await expect(sendPrompt("hi")).rejects.toThrow("Groq API lỗi (429). (502)");
  });

  it("generates fresh message ids and no toolCall for plain text replies", async () => {
    fetchMock.mockImplementation(async () => sseResponse([delta("x"), DONE]));
    const first = await sendPrompt("a");
    const second = await sendPrompt("b");
    expect(first.toolCall).toBeUndefined();
    expect(first.message.id).not.toBe(second.message.id);
  });

  describe("tool calls (T016, T018)", () => {
    const toolDelta = (tc: object) =>
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [tc] } }] })}\n\n`;
    const finish = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\n`;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      });
    const wikiHits = { query: { search: [{ title: "MF", snippet: "Micro <b>frontend</b>" }] } };

    /** `/api/chat` → SSE; host của tool → `tools[host]` (mặc định 404). */
    const routeFetch = (sse: () => Response, tools: Record<string, () => Response> = {}) =>
      fetchMock.mockImplementation(async (url: string) => {
        const { hostname, pathname } = new URL(url);
        if (pathname === "/api/chat") return sse();
        return tools[hostname]?.() ?? json({}, 404);
      });

    it("assembles a tool call from streamed fragments and runs the real tool", async () => {
      routeFetch(
        () =>
          sseResponse([
            toolDelta({ index: 0, id: "call_1", function: { name: "get_weather", arguments: "" } }),
            toolDelta({ index: 0, function: { arguments: '{"city":' } }),
            toolDelta({ index: 0, function: { arguments: '"Huế"}' } }),
            finish,
            DONE,
          ]),
        {
          "geocoding-api.open-meteo.com": () =>
            json({ results: [{ name: "Huế", latitude: 16.46, longitude: 107.59 }] }),
          "api.open-meteo.com": () => json({ current: { temperature_2m: 27.5, weather_code: 3 } }),
        },
      );
      const { message, toolCall } = await sendPrompt("thời tiết Huế?");
      expect(toolCall).toMatchObject({
        id: "call_1",
        name: "get_weather",
        params: { city: "Huế" },
        result: { city: "Huế", temperatureC: 27.5, condition: "Nhiều mây" },
      });
      expect(message).toMatchObject({ status: "sent", content: "Huế hiện 27.5°C, nhiều mây." });
    });

    it("names the tool in backticks when there is no better summary", async () => {
      routeFetch(
        () =>
          sseResponse([
            toolDelta({
              index: 0,
              function: { name: "get_exchange_rate", arguments: '{"from":"usd","to":"vnd"}' },
            }),
            finish,
          ]),
        {
          "open.er-api.com": () =>
            json({ result: "success", time_last_update_utc: "x", rates: { VND: 25000 } }),
        },
      );
      const { message } = await sendPrompt("hi");
      expect(message.content).toBe("Đã chạy `get_exchange_rate`.");
    });

    it("summarises a failed tool in the placeholder message instead of claiming success", async () => {
      routeFetch(
        () =>
          sseResponse([
            toolDelta({
              index: 0,
              function: { name: "define_word", arguments: '{"word":"zzzz"}' },
            }),
            finish,
          ]),
        { "api.dictionaryapi.dev": () => json({}, 404) },
      );
      const { message } = await sendPrompt("hi");
      expect(message.content).toBe("Tool `define_word` lỗi: Dịch vụ ngoài lỗi (404).");
    });

    it("keeps the model text and uses the last valid call when there are several", async () => {
      routeFetch(
        () =>
          sseResponse([
            delta("Để mình tìm."),
            toolDelta({
              index: 0,
              id: "a",
              function: { name: "get_weather", arguments: '{"city":"X"}' },
            }),
            toolDelta({
              index: 1,
              id: "b",
              function: { name: "search_wikipedia", arguments: '{"query":"mf"}' },
            }),
            finish,
          ]),
        { "vi.wikipedia.org": () => json(wikiHits) },
      );
      const { message, toolCall } = await sendPrompt("hi");
      expect(message.content).toBe("Để mình tìm.");
      expect(toolCall).toMatchObject({
        id: "b",
        name: "search_wikipedia",
        params: { query: "mf" },
        result: [{ title: "MF", snippet: "Micro frontend" }],
      });
    });

    describe("response chaining", () => {
      const defineCall = (id: string, word = "store") =>
        sseResponse([
          delta("Để mình tra từ."),
          toolDelta({
            index: 0,
            id,
            function: { name: "define_word", arguments: JSON.stringify({ word }) },
          }),
          finish,
        ]);
      const dictionary = () => json([{ word: "store", meanings: [] }]);
      const bodies = () =>
        fetchMock.mock.calls
          .filter(([url]) => url.endsWith("/api/chat"))
          .map(([, init]) => JSON.parse(init.body));

      it("feeds the tool result back and returns the model's follow-up as the final message", async () => {
        const replies = [defineCall("c1"), sseResponse([delta("Store là kho dùng chung."), DONE])];
        routeFetch(() => replies.shift() as Response, { "api.dictionaryapi.dev": dictionary });
        const onStep = jest.fn();
        const onDelta = jest.fn();

        const { message, toolCall } = await sendPrompt("giải thích store", { onStep, onDelta });

        expect(message).toMatchObject({ status: "sent", content: "Store là kho dùng chung." });
        expect(toolCall).toBeUndefined();
        expect(onStep).toHaveBeenCalledTimes(1);
        expect(onStep.mock.calls[0][0]).toMatchObject({
          message: { content: "Để mình tra từ." },
          toolCall: { id: "c1", name: "define_word" },
        });
        // onStep chạy trước khi message kế tiếp bắt đầu stream.
        expect(onDelta.mock.calls.map(([d]) => d)).toEqual([
          "Để mình tra từ.",
          "Store là kho dùng chung.",
        ]);

        const [first, second] = bodies();
        expect(first).toEqual({ prompt: "giải thích store" });
        expect(second.toolRounds).toEqual([
          {
            content: "Để mình tra từ.",
            calls: [
              {
                id: "c1",
                name: "define_word",
                arguments: '{"word":"store"}',
                result: JSON.stringify({ word: "store", meanings: [] }),
              },
            ],
          },
        ]);
      });

      it("chains several tool rounds in order", async () => {
        const replies = [
          defineCall("c1"),
          defineCall("c2", "state"),
          sseResponse([delta("Xong."), DONE]),
        ];
        routeFetch(() => replies.shift() as Response, { "api.dictionaryapi.dev": dictionary });
        const onStep = jest.fn();

        const { message } = await sendPrompt("hi", { onStep });

        expect(message.content).toBe("Xong.");
        expect(onStep).toHaveBeenCalledTimes(2);
        expect(bodies().map((b) => b.toolRounds?.length ?? 0)).toEqual([0, 1, 2]);
      });

      it("answers every tool call of a round, including ones that could not run", async () => {
        const replies = [
          sseResponse([
            toolDelta({
              index: 0,
              id: "ok",
              function: { name: "define_word", arguments: '{"word":"a"}' },
            }),
            toolDelta({ index: 1, id: "bad", function: { name: "rm_rf", arguments: "{}" } }),
            toolDelta({
              index: 2,
              id: "junk",
              function: { name: "get_weather", arguments: "{city" },
            }),
            finish,
          ]),
          sseResponse([delta("ok"), DONE]),
        ];
        routeFetch(() => replies.shift() as Response, { "api.dictionaryapi.dev": dictionary });

        await sendPrompt("hi");

        const calls = bodies()[1].toolRounds[0].calls as {
          id: string;
          arguments: string;
          result: string;
        }[];
        expect(calls.map((c) => c.id)).toEqual(["ok", "bad", "junk"]);
        expect(JSON.parse(calls[1].result)).toEqual({ error: "Tool không tồn tại." });
        expect(JSON.parse(calls[2].result)).toEqual({ error: "Đối số không hợp lệ." });
        expect(calls[2].arguments).toBe("{}");
      });

      it("does not loop when no tool call actually ran", async () => {
        routeFetch(() =>
          sseResponse([
            toolDelta({ index: 0, function: { name: "rm_rf", arguments: "{}" } }),
            finish,
          ]),
        );
        const onStep = jest.fn();
        await sendPrompt("hi", { onStep });
        expect(onStep).not.toHaveBeenCalled();
        expect(bodies()).toHaveLength(1);
      });

      it("stops after MAX_TOOL_ROUNDS even if the model keeps calling tools", async () => {
        routeFetch(() => defineCall(`c${Math.random()}`), { "api.dictionaryapi.dev": dictionary });
        const onStep = jest.fn();

        const { toolCall } = await sendPrompt("hi", { onStep });

        expect(bodies()).toHaveLength(MAX_TOOL_ROUNDS + 1);
        expect(onStep).toHaveBeenCalledTimes(MAX_TOOL_ROUNDS);
        expect(toolCall?.name).toBe("define_word");
      });

      it("truncates oversized tool results sent back to the model", async () => {
        const replies = [defineCall("c1"), sseResponse([delta("ok"), DONE])];
        routeFetch(() => replies.shift() as Response, {
          "api.dictionaryapi.dev": () =>
            json([
              {
                word: "x",
                meanings: [
                  {
                    partOfSpeech: "noun",
                    definitions: [{ definition: "d".repeat(MAX_TOOL_RESULT_CHARS * 2) }],
                  },
                ],
              },
            ]),
        });
        await sendPrompt("hi");
        const sent = bodies()[1].toolRounds[0].calls[0].result as string;
        expect(sent.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS + 32);
        expect(sent).toContain("[đã cắt bớt]");
      });

      it("keeps earlier steps and rejects when a later round fails", async () => {
        const replies = [defineCall("c1"), new Response("{}", { status: 502 })];
        routeFetch(() => replies.shift() as Response, { "api.dictionaryapi.dev": dictionary });
        const onStep = jest.fn();
        await expect(sendPrompt("hi", { onStep })).rejects.toThrow("502");
        expect(onStep).toHaveBeenCalledTimes(1);
      });
    });

    it("still records the tool call with an error result when the tool API fails", async () => {
      routeFetch(
        () =>
          sseResponse([
            toolDelta({
              index: 0,
              function: { name: "search_wikipedia", arguments: '{"query":"x"}' },
            }),
            finish,
          ]),
        { "vi.wikipedia.org": () => json({}, 500) },
      );
      const { message, toolCall } = await sendPrompt("hi");
      expect(toolCall?.result).toEqual({ error: expect.stringContaining("500") });
      expect(message.status).toBe("sent");
    });

    it.each([
      ["unknown tool", { name: "rm_rf", arguments: "{}" }],
      ["the retired search_docs tool", { name: "search_docs", arguments: '{"query":"x"}' }],
      ["invalid JSON arguments", { name: "get_weather", arguments: "{city" }],
      ["non-object arguments", { name: "get_weather", arguments: "[1]" }],
    ])("ignores a tool call with %s", async (_name, fn) => {
      routeFetch(() => sseResponse([delta("ok"), toolDelta({ index: 0, function: fn }), finish]));
      const { toolCall } = await sendPrompt("hi");
      expect(toolCall).toBeUndefined();
    });

    it("falls back to empty params and a generated id when arguments/id are missing", async () => {
      routeFetch(() => sseResponse([toolDelta({ function: { name: "get_weather" } }), finish]));
      const { toolCall } = await sendPrompt("hi");
      expect(toolCall?.params).toEqual({});
      expect(toolCall?.id).toBeTruthy();
    });

    it("does not report a tool call when the stream was interrupted", async () => {
      routeFetch(() =>
        sseResponse([
          delta("dở"),
          toolDelta({ index: 0, function: { name: "get_weather", arguments: '{"city":"X"}' } }),
        ]),
      );
      const { message, toolCall } = await sendPrompt("hi");
      expect(message.status).toBe("interrupted");
      expect(toolCall).toBeUndefined();
    });
  });

  describe("errors, timeout and interruption (T014/T015)", () => {
    const errorStream = (chunks: string[], error: Error) => {
      const encoder = new TextEncoder();
      let i = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (i < chunks.length) controller.enqueue(encoder.encode(chunks[i++]));
            else controller.error(error);
          },
        }),
      );
    };

    it("rejects with ChatTimeoutError when fetch never answers within timeoutMs", async () => {
      fetchMock.mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
          }),
      );
      await expect(sendPrompt("hi", { timeoutMs: 20 })).rejects.toBeInstanceOf(ChatTimeoutError);
    });

    it("rejects with ChatTimeoutError when the stream stalls before any content", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
            },
          }),
        );
      });
      await expect(sendPrompt("hi", { timeoutMs: 20 })).rejects.toBeInstanceOf(ChatTimeoutError);
    });

    it("keeps partial content as interrupted when the stream stalls midway", async () => {
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        const encoder = new TextEncoder();
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode(delta("một phần")));
              init.signal?.addEventListener("abort", () => controller.error(new Error("aborted")));
            },
          }),
        );
      });
      const onDelta = jest.fn();
      const { message, toolCall } = await sendPrompt("hi", { timeoutMs: 20, onDelta });
      expect(onDelta).toHaveBeenCalledWith("một phần");
      expect(message).toMatchObject({ status: "interrupted", content: "một phần" });
      expect(toolCall).toBeUndefined();
    });

    it("keeps partial content as interrupted on a network error midway", async () => {
      fetchMock.mockResolvedValue(errorStream([delta("abc")], new Error("network down")));
      const { message } = await sendPrompt("hi");
      expect(message).toMatchObject({ status: "interrupted", content: "abc" });
    });

    it("rejects when the stream errors before any content", async () => {
      fetchMock.mockResolvedValue(errorStream([], new Error("network down")));
      await expect(sendPrompt("hi")).rejects.toThrow("network down");
    });

    it("marks a stream closed without [DONE]/finish_reason as interrupted", async () => {
      fetchMock.mockResolvedValue(sseResponse([delta("cụt")]));
      const { message } = await sendPrompt("hi");
      expect(message).toMatchObject({ status: "interrupted", content: "cụt" });
    });

    it("rejects when the stream closes with no content and no [DONE]", async () => {
      fetchMock.mockResolvedValue(sseResponse([]));
      await expect(sendPrompt("hi")).rejects.toThrow();
    });

    it("treats finish_reason as a clean end even without [DONE]", async () => {
      const finish = `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\n`;
      fetchMock.mockResolvedValue(sseResponse([delta("xong"), finish]));
      const { message } = await sendPrompt("hi");
      expect(message.status).toBe("sent");
    });

    it("rejects when fetch itself fails", async () => {
      fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
      await expect(sendPrompt("hi")).rejects.toThrow("Failed to fetch");
    });

    it("rethrows instead of reporting interruption when the caller aborts", async () => {
      const controller = new AbortController();
      fetchMock.mockImplementation(async () => {
        controller.abort();
        return errorStream([delta("abc")], new Error("aborted"));
      });
      await expect(sendPrompt("hi", { signal: controller.signal })).rejects.toThrow();
    });
  });
});
