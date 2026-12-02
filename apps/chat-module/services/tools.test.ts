/** @jest-environment node */
import { TOOL_DEFINITIONS, executeTool, isKnownTool } from "./tools";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const calledUrl = (fetchMock: jest.Mock, n: number) => new URL(String(fetchMock.mock.calls[n][0]));

describe("tools", () => {
  const fetchMock = jest.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("defines the five tools, each with at least one required parameter", () => {
    expect(TOOL_DEFINITIONS.map((t) => t.function.name)).toEqual([
      "get_weather",
      "search_wikipedia",
      "get_exchange_rate",
      "get_crypto_price",
      "define_word",
    ]);
    TOOL_DEFINITIONS.forEach((t) =>
      expect(t.function.parameters.required.length).toBeGreaterThan(0),
    );
  });

  it("get_weather geocodes the city then reads current weather", async () => {
    fetchMock
      .mockResolvedValueOnce(
        json({ results: [{ name: "Đà Nẵng", latitude: 16.07, longitude: 108.22 }] }),
      )
      .mockResolvedValueOnce(json({ current: { temperature_2m: 31.4, weather_code: 3 } }));
    const executed = await executeTool("get_weather", { city: " Đà Nẵng " });
    expect(calledUrl(fetchMock, 0).hostname).toBe("geocoding-api.open-meteo.com");
    expect(calledUrl(fetchMock, 0).searchParams.get("name")).toBe("Đà Nẵng");
    expect(calledUrl(fetchMock, 1).searchParams.get("latitude")).toBe("16.07");
    expect(executed?.result).toEqual({
      city: "Đà Nẵng",
      temperatureC: 31.4,
      condition: "Nhiều mây",
    });
  });

  it("get_weather defaults the city to Hà Nội and reports an unknown city as an error", async () => {
    fetchMock.mockResolvedValueOnce(json({}));
    const executed = await executeTool("get_weather", {});
    expect(calledUrl(fetchMock, 0).searchParams.get("name")).toBe("Hà Nội");
    expect(executed?.result).toEqual({ error: expect.stringContaining("Hà Nội") });
  });

  it("search_wikipedia maps hits to {title, snippet} with HTML stripped", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        query: {
          search: [
            {
              title: "Micro frontend",
              snippet: 'Kiến trúc <span class="searchmatch">mfe</span> &amp; web',
            },
          ],
        },
      }),
    );
    const executed = await executeTool("search_wikipedia", { query: "mfe" });
    expect(calledUrl(fetchMock, 0).hostname).toBe("vi.wikipedia.org");
    expect(calledUrl(fetchMock, 0).searchParams.get("srsearch")).toBe("mfe");
    expect(executed?.result).toEqual([{ title: "Micro frontend", snippet: "Kiến trúc mfe & web" }]);
  });

  it("search_wikipedia requires a non-empty query", async () => {
    const executed = await executeTool("search_wikipedia", { query: "  " });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(executed?.result).toEqual({ error: expect.any(String) });
  });

  it("get_exchange_rate converts using the rate for the base currency", async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        result: "success",
        time_last_update_utc: "Tue, 01 Dec 2026 00:00:01 +0000",
        rates: { VND: 25000 },
      }),
    );
    const executed = await executeTool("get_exchange_rate", { from: "usd", to: "vnd", amount: 2 });
    expect(calledUrl(fetchMock, 0).pathname).toBe("/v6/latest/USD");
    expect(executed?.result).toEqual({
      from: "USD",
      to: "VND",
      rate: 25000,
      amount: 2,
      converted: 50000,
      updatedAt: "Tue, 01 Dec 2026 00:00:01 +0000",
    });
  });

  it("get_exchange_rate rejects bad currency codes and unknown target currencies", async () => {
    expect(
      (await executeTool("get_exchange_rate", { from: "dollars", to: "vnd" }))?.result,
    ).toEqual({
      error: expect.any(String),
    });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(
      json({ result: "success", time_last_update_utc: "x", rates: {} }),
    );
    expect((await executeTool("get_exchange_rate", { from: "usd", to: "xyz" }))?.result).toEqual({
      error: expect.stringContaining("XYZ"),
    });
  });

  it("get_crypto_price reads price and rounded 24h change", async () => {
    fetchMock.mockResolvedValueOnce(json({ bitcoin: { usd: 91234.5, usd_24h_change: 1.23456 } }));
    const executed = await executeTool("get_crypto_price", { coin: "Bitcoin" });
    expect(calledUrl(fetchMock, 0).hostname).toBe("api.coingecko.com");
    expect(calledUrl(fetchMock, 0).searchParams.get("ids")).toBe("bitcoin");
    expect(calledUrl(fetchMock, 0).searchParams.get("vs_currencies")).toBe("usd");
    expect(executed?.result).toEqual({
      coin: "bitcoin",
      currency: "usd",
      price: 91234.5,
      change24hPercent: 1.23,
    });
  });

  it("get_crypto_price reports an unknown coin as an error", async () => {
    fetchMock.mockResolvedValueOnce(json({}));
    const executed = await executeTool("get_crypto_price", { coin: "notacoin", currency: "VND" });
    expect(calledUrl(fetchMock, 0).searchParams.get("vs_currencies")).toBe("vnd");
    expect(executed?.result).toEqual({ error: expect.stringContaining("notacoin") });
  });

  it("define_word returns phonetic and up to three meanings", async () => {
    const meaning = (partOfSpeech: string, definition: string) => ({
      partOfSpeech,
      definitions: [{ definition }, { definition: "ignored" }],
    });
    fetchMock.mockResolvedValueOnce(
      json([
        {
          word: "hello",
          phonetic: "/həˈləʊ/",
          meanings: [
            meaning("noun", "a greeting"),
            meaning("verb", "to greet"),
            meaning("adj", "a"),
            meaning("adv", "b"),
          ],
        },
      ]),
    );
    const executed = await executeTool("define_word", { word: "hello" });
    expect(calledUrl(fetchMock, 0).pathname).toBe("/api/v2/entries/en/hello");
    expect(executed?.result).toEqual({
      word: "hello",
      phonetic: "/həˈləʊ/",
      meanings: [
        { partOfSpeech: "noun", definition: "a greeting" },
        { partOfSpeech: "verb", definition: "to greet" },
        { partOfSpeech: "adj", definition: "a" },
      ],
    });
  });

  it("returns an error result on non-2xx and on network failure", async () => {
    fetchMock.mockResolvedValueOnce(json({}, 404));
    expect((await executeTool("define_word", { word: "zzzz" }))?.result).toEqual({
      error: expect.stringContaining("404"),
    });
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    expect((await executeTool("define_word", { word: "a" }))?.result).toEqual({
      error: "Failed to fetch",
    });
  });

  it("times out a hanging fetch and reports an error result", async () => {
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    const executed = await executeTool("define_word", { word: "a" }, { timeoutMs: 20 });
    expect(executed?.result).toEqual({ error: expect.stringContaining("hết thời gian") });
  });

  it("rethrows when the caller aborts", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) =>
          init.signal?.addEventListener("abort", () =>
            reject(new DOMException("aborted", "AbortError")),
          ),
        ),
    );
    const pending = executeTool("define_word", { word: "a" }, { signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toThrow();
  });

  it("rejects unknown tools, including the old name and prototype keys", async () => {
    expect(await executeTool("nope", {})).toBeUndefined();
    expect(await executeTool("search_docs", { query: "x" })).toBeUndefined();
    expect(isKnownTool("toString")).toBe(false);
  });
});
