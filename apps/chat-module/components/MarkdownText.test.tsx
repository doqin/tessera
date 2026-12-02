import { render, screen } from "@testing-library/react";
import { MarkdownText } from "./MarkdownText";

describe("MarkdownText", () => {
  it("renders headings, lists and quotes", () => {
    const { container } = render(<MarkdownText text={"## Tiêu đề\n\n- một\n- hai\n\n> trích"} />);
    expect(screen.getByRole("heading", { name: "Tiêu đề" })).toBeInTheDocument();
    expect(container.querySelectorAll("li")).toHaveLength(2);
    expect(container.querySelector("blockquote")).not.toBeNull();
  });

  it("renders fenced code with its language tag", () => {
    const { container } = render(<MarkdownText text={"```ts\nconst a = 1;\n```"} />);
    const code = container.querySelector("pre code");
    expect(code).toHaveAttribute("data-lang", "ts");
    expect(code?.textContent).toBe("const a = 1;");
  });

  it("renders ordered lists", () => {
    const { container } = render(<MarkdownText text={"1. một\n2. hai"} />);
    expect(container.querySelector("ol")).not.toBeNull();
  });

  it("renders safe links as anchors", () => {
    render(<MarkdownText text={"[tài liệu](https://example.com)"} />);
    expect(screen.getByRole("link", { name: "tài liệu" })).toHaveAttribute(
      "href",
      "https://example.com",
    );
  });

  it("does not create anchors for unsafe link schemes", () => {
    render(<MarkdownText text={"[x](javascript:alert(1))"} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText(/x/)).toBeInTheDocument();
  });

  it("renders paragraph text", () => {
    render(<MarkdownText text="chỉ là chữ" />);
    expect(screen.getByText("chỉ là chữ")).toBeInTheDocument();
  });

  it("renders a table with header, aligned cells and inline formatting", () => {
    const { container } = render(
      <MarkdownText text={"| Tool | Giá |\n|:--|--:|\n| `get_weather` | **29** |"} />,
    );
    expect(container.querySelectorAll("thead th")).toHaveLength(2);
    expect(screen.getByRole("columnheader", { name: "Giá" })).toHaveStyle({ textAlign: "right" });
    expect(container.querySelector("tbody td code")?.textContent).toBe("get_weather");
    expect(container.querySelector("tbody td strong")?.textContent).toBe("29");
  });

  it("renders a header-only table without an empty tbody", () => {
    const { container } = render(<MarkdownText text={"| a |\n|---|"} />);
    expect(container.querySelector("table")).not.toBeNull();
    expect(container.querySelector("tbody")).toBeNull();
  });
});
