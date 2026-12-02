import {
  MAX_CALLS_PER_ROUND,
  MAX_TOOL_RESULT_CHARS,
  MAX_TOOL_ROUNDS,
  parseToolRounds,
  serializeToolResult,
  toolRoundMessages,
} from "./toolRounds";

const call = { id: "c1", name: "get_weather", arguments: '{"city":"Huế"}', result: "{}" };

describe("toolRounds", () => {
  it("serializes results and truncates the long ones", () => {
    expect(serializeToolResult({ a: 1 })).toBe('{"a":1}');
    expect(serializeToolResult(undefined)).toBe("null");
    const long = serializeToolResult("x".repeat(MAX_TOOL_RESULT_CHARS * 2));
    expect(long.length).toBeLessThanOrEqual(MAX_TOOL_RESULT_CHARS + 32);
    expect(long.endsWith("[đã cắt bớt]")).toBe(true);
  });

  it("treats missing toolRounds as none", () => {
    expect(parseToolRounds(undefined)).toEqual([]);
  });

  it("accepts a well-formed round", () => {
    expect(parseToolRounds([{ content: "", calls: [call] }])).toEqual([
      { content: "", calls: [call] },
    ]);
  });

  it.each([
    ["non-array", "x"],
    [
      "too many rounds",
      Array.from({ length: MAX_TOOL_ROUNDS + 1 }, () => ({ content: "", calls: [call] })),
    ],
    ["non-object round", [1]],
    ["non-string content", [{ content: 1, calls: [call] }]],
    ["missing calls", [{ content: "" }]],
    ["empty calls", [{ content: "", calls: [] }]],
    [
      "too many calls",
      [{ content: "", calls: Array.from({ length: MAX_CALLS_PER_ROUND + 1 }, () => call) }],
    ],
    ["non-object call", [{ content: "", calls: [1] }]],
    ["empty id", [{ content: "", calls: [{ ...call, id: "" }] }]],
    ["missing name", [{ content: "", calls: [{ ...call, name: undefined }] }]],
    ["non-string arguments", [{ content: "", calls: [{ ...call, arguments: {} }] }]],
    [
      "oversized result",
      [{ content: "", calls: [{ ...call, result: "x".repeat(MAX_TOOL_RESULT_CHARS + 33) }] }],
    ],
  ])("rejects %s", (_name, value) => {
    expect(parseToolRounds(value)).toBeUndefined();
  });

  it("expands rounds into assistant + tool messages", () => {
    expect(toolRoundMessages([{ content: "hi", calls: [call, { ...call, id: "c2" }] }])).toEqual([
      {
        role: "assistant",
        content: "hi",
        tool_calls: [
          {
            id: "c1",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"Huế"}' },
          },
          {
            id: "c2",
            type: "function",
            function: { name: "get_weather", arguments: '{"city":"Huế"}' },
          },
        ],
      },
      { role: "tool", tool_call_id: "c1", content: "{}" },
      { role: "tool", tool_call_id: "c2", content: "{}" },
    ]);
  });
});
