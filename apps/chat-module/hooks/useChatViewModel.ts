"use client";

import { useCallback } from "react";
import { useIntegrationStore } from "@tessera/integration-store";
import { sendPrompt } from "../services/chatService";
import {
  getChatSession,
  resetChatSession,
  setSending,
  updateMessages,
  useChatSession,
} from "../services/chatSessionStore";
import { buildHistory } from "../services/contextWindow";
import type { Message } from "../types/chat";

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Thêm message mới hoặc ghi đè message cùng id (message agent được cập nhật dần khi streaming). */
function upsertMessage(messages: Message[], next: Message): Message[] {
  return messages.some((m) => m.id === next.id)
    ? messages.map((m) => (m.id === next.id ? next : m))
    : [...messages, next];
}

export interface ChatViewModel {
  messages: Message[];
  isSending: boolean;
  submitPrompt: (promptText: string) => Promise<void>;
  /** Xoá hội thoại + ngữ cảnh; phản hồi muộn của request đang chạy bị bỏ qua. */
  newConversation: () => void;
}

export function useChatViewModel(): ChatViewModel {
  // Hội thoại nằm ở store cấp module (không phải state của component) nên sống qua điều hướng.
  const { messages, isSending } = useChatSession();
  const setLastToolCall = useIntegrationStore((state) => state.setLastToolCall);

  const submitPrompt = useCallback(
    async (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) return;

      const { epoch } = getChatSession();
      // Người dùng bấm "Cuộc trò chuyện mới" khi request còn chạy → bỏ qua mọi cập nhật muộn.
      const isStale = () => getChatSession().epoch !== epoch;
      const history = buildHistory(getChatSession().messages);
      const userMessage: Message = {
        id: createId(),
        role: "user",
        content: trimmed,
        status: "sent",
        createdAt: new Date().toISOString(),
      };
      updateMessages((prev) => [...prev, userMessage]);
      setSending(true);

      const agentId = createId();
      let streamed = "";

      try {
        const { message, toolCall } = await sendPrompt(trimmed, {
          history,
          onDelta: (delta) => {
            streamed += delta;
            const partial: Message = {
              id: agentId,
              role: "agent",
              content: streamed,
              status: "sent",
              createdAt: new Date().toISOString(),
            };
            if (!isStale()) updateMessages((prev) => upsertMessage(prev, partial));
          },
        });
        if (isStale()) return;
        updateMessages((prev) => upsertMessage(prev, { ...message, id: agentId }));
        if (toolCall) {
          setLastToolCall(toolCall);
        }
      } catch {
        if (isStale()) return;
        updateMessages((prev) => [
          ...prev,
          {
            id: createId(),
            role: "agent",
            content: "Không nhận được phản hồi, thử lại.",
            status: "error",
            createdAt: new Date().toISOString(),
          },
        ]);
      } finally {
        if (!isStale()) setSending(false);
      }
    },
    [setLastToolCall],
  );

  return { messages, isSending, submitPrompt, newConversation: resetChatSession };
}
