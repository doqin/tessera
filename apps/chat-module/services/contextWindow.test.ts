import type { Message } from "../types/chat";
import {
  MAX_HISTORY_CHARS,
  MAX_HISTORY_MESSAGES,
  buildHistory,
  parseHistory,
} from "./contextWindow";

const msg = (
  role: Message["role"],
  content: string,
  status: Message["status"] = "sent",
): Message => ({
  id: `${role}-${content.slice(0, 8)}-${Math.random()}`,
  role,
  content,
  status,
  createdAt: "now",
});

describe("buildHistory", () => {
  it("maps agent to assistant and keeps order", () => {
    expect(buildHistory([msg("user", "hi"), msg("agent", "hello")])).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "hello" },
    ]);
  });

  it("drops errored, interrupted and empty agent messages but keeps user messages", () => {
    const history = buildHistory([
      msg("user", "a"),
      msg("agent", "Không nhận được phản hồi, thử lại.", "error"),
      msg("user", "b"),
      msg("agent", "dở", "interrupted"),
      msg("agent", "   "),
      msg("user", "c"),
    ]);
    expect(history).toEqual([
      { role: "user", content: "a" },
      { role: "user", content: "b" },
      { role: "user", content: "c" },
    ]);
  });

  it("keeps only the most recent MAX_HISTORY_MESSAGES", () => {
    const messages = Array.from({ length: MAX_HISTORY_MESSAGES + 5 }, (_, i) =>
      msg("user", `m${i}`),
    );
    const history = buildHistory(messages);
    expect(history).toHaveLength(MAX_HISTORY_MESSAGES);
    expect(history[0].content).toBe("m5");
    expect(history.at(-1)?.content).toBe(`m${MAX_HISTORY_MESSAGES + 4}`);
  });

  it("trims oldest messages to fit MAX_HISTORY_CHARS and never skips over one to keep older ones", () => {
    const big = "x".repeat(MAX_HISTORY_CHARS - 10);
    const history = buildHistory([
      msg("user", "old"),
      msg("agent", big),
      msg("user", "tail-message"),
    ]);
    expect(history).toEqual([{ role: "user", content: "tail-message" }]);
    const total = history.reduce((n, h) => n + h.content.length, 0);
    expect(total).toBeLessThanOrEqual(MAX_HISTORY_CHARS);
  });

  it("returns an empty history for no messages", () => {
    expect(buildHistory([])).toEqual([]);
  });
});

describe("parseHistory", () => {
  it("treats a missing history as empty", () => {
    expect(parseHistory(undefined)).toEqual([]);
  });

  it("accepts a valid history", () => {
    const h = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
    ];
    expect(parseHistory(h)).toEqual(h);
  });

  it.each([
    ["non-array", "x"],
    ["unknown role", [{ role: "system", content: "x" }]],
    ["non-string content", [{ role: "user", content: 5 }]],
    ["null entry", [null]],
    [
      "too many entries",
      Array.from({ length: MAX_HISTORY_MESSAGES + 1 }, () => ({ role: "user", content: "a" })),
    ],
    ["too many characters", [{ role: "user", content: "a".repeat(MAX_HISTORY_CHARS + 1) }]],
  ])("rejects %s", (_name, value) => {
    expect(parseHistory(value)).toBeUndefined();
  });

  it("strips unknown extra fields", () => {
    expect(parseHistory([{ role: "user", content: "a", evil: true }])).toEqual([
      { role: "user", content: "a" },
    ]);
  });
});
