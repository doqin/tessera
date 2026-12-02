import { render, screen } from "@testing-library/react";
import { resetChatSession } from "../services/chatSessionStore";
import ChatModule from "./ChatModule";

describe("ChatModule", () => {
  beforeEach(() => resetChatSession());

  it("renders the empty chat window and the prompt input on mount", () => {
    render(<ChatModule />);
    expect(screen.getByText(/Chưa có tin nhắn/)).toBeInTheDocument();
    expect(screen.getByLabelText("Prompt")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Gửi" })).toBeInTheDocument();
  });
});
