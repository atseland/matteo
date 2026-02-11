"use client";

import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import remarkGfm from "remark-gfm";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

/**
 * Normalize LaTeX delimiters to the format remark-math expects.
 * LLMs often output \[...\] and \(...\) instead of $$...$$ and $...$.
 */
function normalizeLatex(text: string): string {
  // Display math: \[...\] → $$...$$
  let result = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => `$$${math}$$`);
  // Inline math: \(...\) → $...$
  result = result.replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => `$${math}$`);
  return result;
}

export function MarkdownRenderer({ content }: { content: string }) {
  const normalized = normalizeLatex(content);

  return (
    <div className="prose prose-sm max-w-none overflow-x-auto dark:prose-invert">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
