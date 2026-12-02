import type { Message } from "../types/chat";

/** Một lượt hội thoại ở dạng Groq/OpenAI `messages` (chỉ `user`/`assistant`). */
export interface HistoryEntry {
  role: "user" | "assistant";
  content: string;
}

/**
 * Cửa sổ ngữ cảnh (specs/002-chat-module/spec.md §9): client cắt trước khi gửi, proxy kiểm tra lại
 * với cùng giới hạn nên không tin dữ liệu từ client.
 */
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_HISTORY_CHARS = 12_000;

/**
 * Lấy lịch sử gửi kèm prompt mới: message của người dùng + phản hồi agent hoàn chỉnh
 * (`status: "sent"`, không rỗng). Cắt từ message cũ nhất, giữ đoạn cuối liền mạch.
 */
export function buildHistory(messages: Message[]): HistoryEntry[] {
  const usable: HistoryEntry[] = messages
    .filter((m) => m.content.trim() && (m.role === "user" || m.status === "sent"))
    .map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content }));

  const kept: HistoryEntry[] = [];
  let chars = 0;
  for (let i = usable.length - 1; i >= 0 && kept.length < MAX_HISTORY_MESSAGES; i--) {
    const entry = usable[i];
    if (!entry) break;
    chars += entry.content.length;
    if (chars > MAX_HISTORY_CHARS) break;
    kept.unshift(entry);
  }
  return kept;
}

/** Kiểm tra `history` từ request body. `undefined` = không hợp lệ; thiếu → mảng rỗng. */
export function parseHistory(value: unknown): HistoryEntry[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_HISTORY_MESSAGES) return undefined;
  const entries: HistoryEntry[] = [];
  let chars = 0;
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) return undefined;
    const { role, content } = item as { role?: unknown; content?: unknown };
    if ((role !== "user" && role !== "assistant") || typeof content !== "string") return undefined;
    chars += content.length;
    if (chars > MAX_HISTORY_CHARS) return undefined;
    entries.push({ role, content });
  }
  return entries;
}
