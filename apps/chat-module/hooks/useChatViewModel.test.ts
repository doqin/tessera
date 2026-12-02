import { act, renderHook, waitFor } from "@testing-library/react";
import { useIntegrationStore } from "@tessera/integration-store";
import { resetChatSession } from "../services/chatSessionStore";
import { useChatViewModel } from "./useChatViewModel";
import { sendPrompt } from "../services/chatService";

jest.mock("../services/chatService");

const sendPromptMock = sendPrompt as jest.MockedFunction<typeof sendPrompt>;

describe("useChatViewModel", () => {
  beforeEach(() => {
    sendPromptMock.mockReset();
    resetChatSession();
    useIntegrationStore.setState({ lastToolCall: null });
  });

  it("appends the user message immediately on submit", async () => {
    sendPromptMock.mockResolvedValue({
      message: { id: "a1", role: "agent", content: "ok", status: "sent", createdAt: "now" },
    });
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("chào bạn");
    });

    expect(result.current.messages[0]).toMatchObject({ role: "user", content: "chào bạn" });
  });

  it("appends the agent reply once chatService resolves", async () => {
    sendPromptMock.mockResolvedValue({
      message: {
        id: "a1",
        role: "agent",
        content: "phản hồi mẫu",
        status: "sent",
        createdAt: "now",
      },
    });
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("hỏi gì đó");
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[1]).toMatchObject({ role: "agent", content: "phản hồi mẫu" });
  });

  it("sends earlier sent messages as history, excluding errors and the new prompt", async () => {
    const reply = (content: string) => ({
      message: {
        id: "x",
        role: "agent" as const,
        content,
        status: "sent" as const,
        createdAt: "now",
      },
    });
    sendPromptMock
      .mockResolvedValueOnce(reply("one"))
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(reply("three"));
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("q1");
    });
    expect(sendPromptMock.mock.calls[0][1]?.history).toEqual([]);

    await act(async () => {
      await result.current.submitPrompt("q2");
    });
    expect(sendPromptMock.mock.calls[1][1]?.history).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "one" },
    ]);

    await act(async () => {
      await result.current.submitPrompt("q3");
    });
    expect(sendPromptMock.mock.calls[2][1]?.history).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "one" },
      { role: "user", content: "q2" },
    ]);
  });

  it("keeps the conversation when the hook unmounts and mounts again (navigation)", async () => {
    sendPromptMock.mockResolvedValue({
      message: { id: "a1", role: "agent", content: "một", status: "sent", createdAt: "now" },
    });
    const first = renderHook(() => useChatViewModel());
    await act(async () => {
      await first.result.current.submitPrompt("q1");
    });
    first.unmount();

    const second = renderHook(() => useChatViewModel());
    expect(second.result.current.messages.map((x) => x.content)).toEqual(["q1", "một"]);

    await act(async () => {
      await second.result.current.submitPrompt("q2");
    });
    expect(sendPromptMock.mock.calls[1][1]?.history).toEqual([
      { role: "user", content: "q1" },
      { role: "assistant", content: "một" },
    ]);
  });

  it("newConversation clears messages and the next prompt carries no history", async () => {
    sendPromptMock.mockResolvedValue({
      message: { id: "a1", role: "agent", content: "một", status: "sent", createdAt: "now" },
    });
    const { result } = renderHook(() => useChatViewModel());
    await act(async () => {
      await result.current.submitPrompt("q1");
    });
    expect(result.current.messages).toHaveLength(2);

    act(() => result.current.newConversation());
    expect(result.current.messages).toEqual([]);

    await act(async () => {
      await result.current.submitPrompt("q2");
    });
    expect(sendPromptMock.mock.calls[1][1]?.history).toEqual([]);
  });

  it("ignores everything from a request in flight when a new conversation started", async () => {
    let resolveOld!: (v: Awaited<ReturnType<typeof sendPrompt>>) => void;
    let onDeltaOld!: (d: string) => void;
    sendPromptMock.mockImplementationOnce(
      (_p, opts) =>
        new Promise((r) => {
          resolveOld = r;
          onDeltaOld = opts!.onDelta!;
        }),
    );
    const toolCall = { id: "t", name: "get_weather", params: {}, calledAt: "now" };
    const { result } = renderHook(() => useChatViewModel());
    let pendingOld!: Promise<void>;
    act(() => {
      pendingOld = result.current.submitPrompt("cũ");
    });

    act(() => result.current.newConversation());
    expect(result.current.isSending).toBe(false);

    // Lượt mới đang chạy khi lượt cũ về muộn: không được tắt cờ isSending của lượt mới.
    let resolveNew!: (v: Awaited<ReturnType<typeof sendPrompt>>) => void;
    sendPromptMock.mockImplementationOnce(() => new Promise((r) => (resolveNew = r)));
    let pendingNew!: Promise<void>;
    act(() => {
      pendingNew = result.current.submitPrompt("mới");
    });

    await act(async () => {
      onDeltaOld("trễ");
      resolveOld({
        message: {
          id: "x",
          role: "agent",
          content: "trả lời cũ",
          status: "sent",
          createdAt: "now",
        },
        toolCall,
      });
      await pendingOld;
    });
    expect(result.current.messages.map((x) => x.content)).toEqual(["mới"]);
    expect(result.current.isSending).toBe(true);
    expect(useIntegrationStore.getState().lastToolCall).toBeNull();

    await act(async () => {
      resolveNew({
        message: {
          id: "y",
          role: "agent",
          content: "trả lời mới",
          status: "sent",
          createdAt: "now",
        },
      });
      await pendingNew;
    });
    expect(result.current.messages.map((x) => x.content)).toEqual(["mới", "trả lời mới"]);
    expect(result.current.isSending).toBe(false);
  });

  it("adds no error bubble when an old request fails after a new conversation started", async () => {
    let rejectOld!: (e: Error) => void;
    sendPromptMock.mockImplementationOnce(() => new Promise((_r, rej) => (rejectOld = rej)));
    const { result } = renderHook(() => useChatViewModel());
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.submitPrompt("cũ");
    });
    act(() => result.current.newConversation());
    await act(async () => {
      rejectOld(new Error("boom"));
      await pending;
    });
    expect(result.current.messages).toEqual([]);
  });

  it("still records the reply of a request that finishes after the hook unmounted", async () => {
    let resolve!: (v: Awaited<ReturnType<typeof sendPrompt>>) => void;
    sendPromptMock.mockReturnValue(new Promise((r) => (resolve = r)));
    const first = renderHook(() => useChatViewModel());
    let pending!: Promise<void>;
    act(() => {
      pending = first.result.current.submitPrompt("q1");
    });
    first.unmount();

    const second = renderHook(() => useChatViewModel());
    expect(second.result.current.isSending).toBe(true);
    await act(async () => {
      resolve({
        message: { id: "a1", role: "agent", content: "muộn", status: "sent", createdAt: "now" },
      });
      await pending;
    });
    expect(second.result.current.messages.map((x) => x.content)).toEqual(["q1", "muộn"]);
    expect(second.result.current.isSending).toBe(false);
  });

  it("updates the shared integration store when the response carries a toolCall", async () => {
    const toolCall = {
      id: "t1",
      name: "mock_search",
      params: { query: "demo" },
      calledAt: "now",
    };
    sendPromptMock.mockResolvedValue({
      message: { id: "a1", role: "agent", content: "ok", status: "sent", createdAt: "now" },
      toolCall,
    });
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("gọi tool");
    });

    expect(useIntegrationStore.getState().lastToolCall).toEqual(toolCall);
  });

  it("appends an error message and does not throw when chatService rejects", async () => {
    sendPromptMock.mockRejectedValue(new Error("timeout"));
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("sẽ lỗi");
    });

    await waitFor(() => {
      expect(result.current.messages.at(-1)).toMatchObject({ status: "error" });
    });
  });

  it("ignores blank prompts", async () => {
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("   ");
    });

    expect(result.current.messages).toHaveLength(0);
    expect(sendPromptMock).not.toHaveBeenCalled();
  });

  it("updates one agent message in place as deltas stream in", async () => {
    let finish: (value: Awaited<ReturnType<typeof sendPrompt>>) => void = () => undefined;
    sendPromptMock.mockImplementation((_prompt, options) => {
      options?.onDelta?.("Xin ");
      options?.onDelta?.("chào");
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const { result } = renderHook(() => useChatViewModel());

    let pending: Promise<void> = Promise.resolve();
    await act(async () => {
      pending = result.current.submitPrompt("hi");
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[1]).toMatchObject({ role: "agent", content: "Xin chào" });
    const streamingId = result.current.messages[1].id;

    await act(async () => {
      finish({
        message: { id: "x", role: "agent", content: "Xin chào", status: "sent", createdAt: "now" },
      });
      await pending;
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[1].id).toBe(streamingId);
  });

  it("keeps the partial agent message with interrupted status and skips the store update", async () => {
    sendPromptMock.mockImplementation(async (_prompt, options) => {
      options?.onDelta?.("một phần");
      return {
        message: {
          id: "x",
          role: "agent",
          content: "một phần",
          status: "interrupted",
          createdAt: "now",
        },
      };
    });
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("hi");
    });

    expect(result.current.messages).toHaveLength(2);
    expect(result.current.messages[1]).toMatchObject({
      content: "một phần",
      status: "interrupted",
    });
    expect(useIntegrationStore.getState().lastToolCall).toBeNull();
  });

  it("keeps already-streamed text and adds an error message when the call rejects midway", async () => {
    sendPromptMock.mockImplementation(async (_prompt, options) => {
      options?.onDelta?.("dở dang");
      throw new Error("boom");
    });
    const { result } = renderHook(() => useChatViewModel());

    await act(async () => {
      await result.current.submitPrompt("hi");
    });

    expect(result.current.messages.map((m) => m.status)).toEqual(["sent", "sent", "error"]);
    expect(result.current.messages[1].content).toBe("dở dang");
    expect(result.current.isSending).toBe(false);
  });
});
