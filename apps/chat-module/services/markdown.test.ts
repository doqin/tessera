import { parseInline, parseMarkdown } from "./markdown";

describe("parseInline", () => {
  it("returns a single text token for plain text", () => {
    expect(parseInline("xin chào")).toEqual([{ kind: "text", value: "xin chào" }]);
  });

  it("parses bold, italic, code and links", () => {
    const tokens = parseInline("**đậm** *nghiêng* `code` [link](https://example.com)");
    expect(tokens).toEqual([
      { kind: "bold", value: "đậm" },
      { kind: "text", value: " " },
      { kind: "italic", value: "nghiêng" },
      { kind: "text", value: " " },
      { kind: "code", value: "code" },
      { kind: "text", value: " " },
      { kind: "link", value: "link", href: "https://example.com" },
    ]);
  });

  it("supports underscore variants", () => {
    expect(parseInline("__đậm__")).toEqual([{ kind: "bold", value: "đậm" }]);
    expect(parseInline("_nghiêng_")).toEqual([{ kind: "italic", value: "nghiêng" }]);
  });
});

describe("parseMarkdown", () => {
  it("parses paragraphs separated by blank lines", () => {
    const blocks = parseMarkdown("dòng một\ndòng hai\n\nđoạn hai");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ type: "paragraph" });
    expect(blocks[1]).toMatchObject({ type: "paragraph" });
  });

  it("parses headings with level clamped to 3", () => {
    const blocks = parseMarkdown("# Một\n## Hai\n### Ba");
    expect(blocks.map((block) => (block.type === "heading" ? block.level : null))).toEqual([
      1, 2, 3,
    ]);
  });

  it("parses fenced code blocks with a language tag", () => {
    const blocks = parseMarkdown("```ts\nconst a = 1;\n```");
    expect(blocks).toEqual([{ type: "code", lang: "ts", content: "const a = 1;" }]);
  });

  it("closes an unterminated code fence at end of input", () => {
    const blocks = parseMarkdown("```\nlet x");
    expect(blocks[0]).toMatchObject({ type: "code", content: "let x" });
  });

  it("parses bullet and ordered lists", () => {
    const [bullets, ordered] = parseMarkdown("- một\n- hai\n\n1. đầu\n2. cuối");
    expect(bullets).toMatchObject({ type: "list", ordered: false });
    expect(ordered).toMatchObject({ type: "list", ordered: true });
    if (ordered?.type === "list") expect(ordered.items).toHaveLength(2);
  });

  it("parses blockquotes", () => {
    const blocks = parseMarkdown("> trích dẫn\n> nhiều dòng");
    expect(blocks[0]).toMatchObject({ type: "quote" });
    if (blocks[0]?.type === "quote") {
      expect(blocks[0].inline).toEqual([{ kind: "text", value: "trích dẫn nhiều dòng" }]);
    }
  });

  it("handles CRLF input", () => {
    const blocks = parseMarkdown("- a\r\n- b");
    expect(blocks[0]).toMatchObject({ type: "list" });
  });

  describe("tables", () => {
    const text = (inline: unknown) => JSON.stringify(inline);

    it("parses a GFM table with alignment", () => {
      const [block] = parseMarkdown(
        "| Tên | Giá | Ghi chú |\n|:--|--:|:-:|\n| a | 1 | x |\n| b | 2 | y |",
      );
      expect(block).toMatchObject({ type: "table", align: ["left", "right", "center"] });
      if (block?.type !== "table") throw new Error("not a table");
      expect(block.header).toHaveLength(3);
      expect(block.rows).toHaveLength(2);
      expect(text(block.rows[1]?.[0])).toContain("b");
    });

    it("works without outer pipes and interrupts a paragraph", () => {
      const blocks = parseMarkdown("Đây là bảng:\na | b\n--|--\n1 | 2");
      expect(blocks.map((b) => b.type)).toEqual(["paragraph", "table"]);
    });

    it("pads short rows, drops extra cells and parses inline in cells", () => {
      const [block] = parseMarkdown("| a | b |\n|---|---|\n| **x** |\n| 1 | 2 | 3 |");
      if (block?.type !== "table") throw new Error("not a table");
      expect(block.rows[0]).toHaveLength(2);
      expect(block.rows[0]?.[0]).toEqual([{ kind: "bold", value: "x" }]);
      expect(block.rows[0]?.[1]).toEqual([{ kind: "text", value: "" }]);
      expect(block.rows[1]).toHaveLength(2);
    });

    it("does not split on pipes inside code or escaped pipes", () => {
      const [block] = parseMarkdown("| a | b |\n|---|---|\n| `x|y` | p\\|q |");
      if (block?.type !== "table") throw new Error("not a table");
      expect(block.rows[0]?.[0]).toEqual([{ kind: "code", value: "x|y" }]);
      expect(block.rows[0]?.[1]).toEqual([{ kind: "text", value: "p|q" }]);
    });

    it("ends the table at a blank line", () => {
      const blocks = parseMarkdown("| a |\n|---|\n| 1 |\n\nsau bảng");
      expect(blocks.map((b) => b.type)).toEqual(["table", "paragraph"]);
    });

    it.each([
      ["no delimiter row", "| a | b |\n| c | d |"],
      ["column count mismatch", "| a | b |\n|---|"],
      ["delimiter without a pipe", "a b\n---"],
    ])("leaves %s as a paragraph", (_name, input) => {
      expect(parseMarkdown(input).every((b) => b.type !== "table")).toBe(true);
    });
  });
});
