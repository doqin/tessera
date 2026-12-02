"use client";

import { Button, Card } from "@tessera/shared-ui";
import { useChatViewModel } from "../hooks/useChatViewModel";
import { ChatWindow } from "./ChatWindow";
import { PromptInput } from "./PromptInput";

/**
 * Entry point expose qua Module Federation (`chat_module/ChatModule`) — Shell mount component
 * này vào vùng nội dung route `/chat` (specs/001-shell-app/plan.md §4).
 */
export default function ChatModule() {
  const { messages, isSending, submitPrompt, newConversation } = useChatViewModel();

  return (
    <Card className="dq-stack" style={{ flex: 1 }}>
      <div className="dq-row" style={{ justifyContent: "flex-end" }}>
        <Button
          variant="secondary"
          size="sm"
          onClick={newConversation}
          disabled={messages.length === 0 && !isSending}
        >
          Cuộc trò chuyện mới
        </Button>
      </div>
      <ChatWindow messages={messages} />
      <PromptInput onSubmit={submitPrompt} />
    </Card>
  );
}
