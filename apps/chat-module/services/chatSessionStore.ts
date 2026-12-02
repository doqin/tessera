import { useSyncExternalStore } from "react";
import type { Message } from "../types/chat";

export interface ChatSession {
  messages: Message[];
  isSending: boolean;
  /** Tăng mỗi lần reset: lượt gửi cũ so `epoch` để biết hội thoại đã bị thay (spec §9, T021). */
  epoch: number;
}

/**
 * Store in-memory cấp module giữ hội thoại của phiên hiện tại (specs/002-chat-module/spec.md §9,
 * T020). Remote được Shell nạp một lần nên module này sống qua các lần mount/unmount của
 * `ChatModule` khi điều hướng `/chat` ↔ `/dashboard`. Cố ý không ghi localStorage: F5 = phiên mới.
 */
const INITIAL: ChatSession = { messages: [], isSending: false, epoch: 0 };
let session = INITIAL;
const listeners = new Set<() => void>();

function commit(next: ChatSession) {
  session = next;
  listeners.forEach((listener) => listener());
}

export const getChatSession = (): ChatSession => session;

export function subscribeChatSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function updateMessages(updater: (messages: Message[]) => Message[]) {
  commit({ ...session, messages: updater(session.messages) });
}

export function setSending(isSending: boolean) {
  commit({ ...session, isSending });
}

/** Xoá hội thoại (nút "Cuộc trò chuyện mới"; cũng dùng trong test). */
export function resetChatSession() {
  commit({ ...INITIAL, epoch: session.epoch + 1 });
}

export function useChatSession(): ChatSession {
  return useSyncExternalStore(subscribeChatSession, getChatSession, () => INITIAL);
}
