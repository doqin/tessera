import {
  getChatSession,
  resetChatSession,
  setSending,
  subscribeChatSession,
  updateMessages,
} from "./chatSessionStore";

const m = (id: string) => ({
  id,
  role: "user" as const,
  content: id,
  status: "sent" as const,
  createdAt: "now",
});

describe("chatSessionStore", () => {
  beforeEach(() => resetChatSession());

  it("starts empty", () => {
    expect(getChatSession()).toEqual({ messages: [], isSending: false });
  });

  it("applies updater functions to messages and notifies subscribers", () => {
    const listener = jest.fn();
    const unsubscribe = subscribeChatSession(listener);
    updateMessages((prev) => [...prev, m("a")]);
    updateMessages((prev) => [...prev, m("b")]);
    expect(getChatSession().messages.map((x) => x.id)).toEqual(["a", "b"]);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    setSending(true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getChatSession().isSending).toBe(true);
  });

  it("reset clears messages and the sending flag", () => {
    updateMessages(() => [m("a")]);
    setSending(true);
    resetChatSession();
    expect(getChatSession()).toEqual({ messages: [], isSending: false });
  });
});
