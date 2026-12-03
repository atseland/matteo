/**
 * The tutor ends an answer that leaves work to the student with a paragraph that starts «**Din tur:**» (see the system
 * prompt, src/lib/rag/context.ts). The chat shows that paragraph, and what follows it, as its own block. This remark
 * plugin does it on the parsed answer, so the text is read as markdown once: a code block that quotes the lead-in stays
 * code, and reference links work across the block's edge.
 */

/** The class on the <section> the plugin makes; MarkdownRenderer gives it its heading. */
export const YOUR_TURN_CLASS = "din-tur";

type Node = {
  type: string;
  value?: string;
  data?: { hName?: string; hProperties?: Record<string, unknown> };
  children?: Node[];
};

const textOf = (node: Node): string => node.value ?? (node.children ?? []).map(textOf).join("");

/** The paragraph without its lead-in, or null when it doesn't start with one. */
function withoutLeadIn(node: Node): Node[] | null {
  if (node.type !== "paragraph") return null;
  const [first, ...rest] = node.children ?? [];
  if (first?.type !== "strong") return null;
  const bold = textOf(first);
  if (bold !== "Din tur:") {
    // The colon outside the bold.
    if (bold !== "Din tur" || rest[0]?.type !== "text" || !/^[ \t]*:/.test(rest[0].value ?? "")) return null;
    rest[0] = { ...rest[0], value: rest[0].value!.replace(/^[ \t]*:/, "") };
  }
  if (rest[0]?.type === "text") rest[0] = { ...rest[0], value: rest[0].value!.trimStart() };
  return rest.filter((n) => n.type !== "text" || n.value);
}

/**
 * Wraps the last top-level «Din tur» paragraph, and what follows it, in a section. A lead-in with nothing after it is
 * hidden (it streams in before its text), unless `continues`: a graph or video then follows outside this markdown.
 */
export function remarkYourTurn({ continues = false }: { continues?: boolean } = {}) {
  return (tree: Node) => {
    const blocks = tree.children ?? [];
    for (let i = blocks.length - 1; i >= 0; i--) {
      const inline = withoutLeadIn(blocks[i]);
      if (!inline) continue;
      const content = [...(inline.length ? [{ ...blocks[i], children: inline }] : []), ...blocks.slice(i + 1)];
      // Link and footnote definitions show nothing.
      const shows = content.some((n) => n.type !== "definition" && n.type !== "footnoteDefinition");
      const section: Node = {
        type: "yourTurn",
        data: { hName: "section", hProperties: { className: [YOUR_TURN_CLASS] } },
        children: content,
      };
      tree.children = [...blocks.slice(0, i), ...(shows || continues ? [section] : content)];
      return;
    }
  };
}
