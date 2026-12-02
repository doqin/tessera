/**
 * Vòng gọi tool (specs/002-chat-module/spec.md §9, "chuỗi phản hồi"): sau khi chạy tool, client gửi
 * kết quả ngược lại cho model để nó viết tiếp hoặc gọi tool tiếp. Chia sẻ giữa client
 * (`chatService`) và proxy (`groqProxy`) — proxy không tin dữ liệu từ client nên kiểm tra lại.
 */

/** Số vòng tool tối đa trong một lượt; hết số vòng, proxy bỏ `tools` để ép model trả lời bằng text. */
export const MAX_TOOL_ROUNDS = 4;
/** Số tool-call tối đa trong một vòng. */
export const MAX_CALLS_PER_ROUND = 8;
/** Kết quả tool gửi cho model bị cắt ở độ dài này (dictionary/wiki có thể rất dài). */
export const MAX_TOOL_RESULT_CHARS = 4_000;

export interface ToolRoundCall {
  id: string;
  name: string;
  /** Chuỗi JSON object của đối số (đúng dạng Groq/OpenAI `function.arguments`). */
  arguments: string;
  /** Kết quả tool đã được JSON.stringify (và cắt) — nội dung message `role: "tool"`. */
  result: string;
}

export interface ToolRound {
  /** Text model đã viết trước khi gọi tool (có thể rỗng). */
  content: string;
  calls: ToolRoundCall[];
}

/** Chuỗi hoá kết quả tool cho model, cắt theo `MAX_TOOL_RESULT_CHARS`. */
export function serializeToolResult(result: unknown): string {
  const text = JSON.stringify(result ?? null) ?? "null";
  return text.length > MAX_TOOL_RESULT_CHARS
    ? `${text.slice(0, MAX_TOOL_RESULT_CHARS)}…[đã cắt bớt]`
    : text;
}

/** Kiểm tra `toolRounds` từ request body. `undefined` = không hợp lệ; thiếu → mảng rỗng. */
export function parseToolRounds(value: unknown): ToolRound[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_TOOL_ROUNDS) return undefined;
  const rounds: ToolRound[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) return undefined;
    const { content, calls } = item as { content?: unknown; calls?: unknown };
    if (typeof content !== "string") return undefined;
    if (!Array.isArray(calls) || calls.length === 0 || calls.length > MAX_CALLS_PER_ROUND) {
      return undefined;
    }
    const parsedCalls: ToolRoundCall[] = [];
    for (const call of calls as unknown[]) {
      if (typeof call !== "object" || call === null) return undefined;
      const { id, name, arguments: args, result } = call as Record<string, unknown>;
      if (
        typeof id !== "string" ||
        !id ||
        typeof name !== "string" ||
        !name ||
        typeof args !== "string" ||
        typeof result !== "string" ||
        // Chừa chỗ cho hậu tố "…[đã cắt bớt]" của serializeToolResult.
        result.length > MAX_TOOL_RESULT_CHARS + 32
      ) {
        return undefined;
      }
      parsedCalls.push({ id, name, arguments: args, result });
    }
    rounds.push({ content, calls: parsedCalls });
  }
  return rounds;
}

/** Mở các vòng thành message Groq/OpenAI: `assistant` (kèm `tool_calls`) rồi từng `tool`. */
export function toolRoundMessages(rounds: ToolRound[]): object[] {
  return rounds.flatMap((round) => [
    {
      role: "assistant",
      content: round.content || null,
      tool_calls: round.calls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      })),
    },
    ...round.calls.map((call) => ({
      role: "tool",
      tool_call_id: call.id,
      content: call.result,
    })),
  ]);
}
