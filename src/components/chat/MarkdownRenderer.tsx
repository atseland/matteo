"use client";

import { useRef, useEffect } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import renderMathInElement from "katex/contrib/auto-render";
import "katex/dist/katex.min.css";

/**
 * Pre-process LLM output so that LaTeX delimiters survive markdown parsing.
 *
 * ReactMarkdown interprets \[ as an escaped bracket (just "["), so we must
 * convert \[...\] and \(...\) to $$...$$ and $...$ BEFORE markdown processing.
 * Dollar-sign delimiters have no special meaning in markdown and pass through.
 */
function normalizeLatex(text: string): string {
  // Display math: \[...\] → $$...$$  (handles multi-line)
  let result = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => `$$${math}$$`);
  // Inline math: \(...\) → $...$
  result = result.replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => `$${math}$`);
  return result;
}

export function MarkdownRenderer({ content }: { content: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  const normalized = normalizeLatex(content);

  // After ReactMarkdown renders, use KaTeX auto-render as a safety net
  // to catch any math that remark-math might have missed.
  useEffect(() => {
    if (containerRef.current) {
      renderMathInElement(containerRef.current, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true },
        ],
        throwOnError: false,
      });
    }
  }, [content]);

  return (
    <div
      ref={containerRef}
      className="prose prose-sm max-w-none overflow-x-auto dark:prose-invert"
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
