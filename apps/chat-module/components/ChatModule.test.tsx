import { act, fireEvent, render, screen } from "@testing-library/react";
import { resetChatSession, updateMessages } from "../services/chatSessionStore";
import ChatModule from "./ChatModule";

describe("ChatModule", () => {
  beforeEach(() => resetChatSession());

  it("renders the empty chat window and the prompt input on mount", () => {
    render(<ChatModule />);
    expect(screen.getByText(/Chưa có tin nhắn/)).toBeInTheDocument();
    expect(screen.getByLabelText("Prompt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gửi" })).toBeInTheDocument();
  });

  it("disables the new-conversation button while the chat is empty", () => {
    render(<ChatModule />);
    expect(screen.getByRole("button", { name: "Cuộc trò chuyện mới" })).toBeDisabled();
  });

  it("clears the conversation when the new-conversation button is clicked", () => {
    act(() => {
      updateMessages(() => [
        { id: "1", role: "user", content: "xin chào", status: "sent", createdAt: "now" },
      ]);
    });
    render(<ChatModule />);
    expect(screen.getByText("xin chào")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cuộc trò chuyện mới" }));

    expect(screen.queryByText("xin chào")).not.toBeInTheDocument();
    expect(screen.getByText(/Chưa có tin nhắn/)).toBeInTheDocument();
  });
});
