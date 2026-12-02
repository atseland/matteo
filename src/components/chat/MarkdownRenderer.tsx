"use client";

import { useContext, useEffect, useRef, type MouseEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import renderMathInElement from "katex/contrib/auto-render";
import "katex/dist/katex.min.css";
import { formulaKey, MARKER, type Figure, type Video } from "@/lib/ui-types";
import { Graph } from "./Graph";
import { PointingContext } from "./pointing";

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

/** Anything in double brackets that isn't a marker the server placed: models sometimes imitate one ("[[g1]]"). */
const STRAY_MARKER = /\[\[[\w:.-]{1,40}\]\]/g;

/**
 * Text and the figures and videos placed in it ([[figur:g1]], [[video:v1]]), in order. Each figure or video is shown
 * once, where it was first placed, and other double-bracket tokens are dropped.
 */
export function splitMarkers(content: string): ({ text: string } | { kind: "figur" | "video"; id: string })[] {
  const out: ({ text: string } | { kind: "figur" | "video"; id: string })[] = [];
  const seen = new Set<string>();
  const text = (t: string) => {
    const clean = t.replace(STRAY_MARKER, "");
    if (clean) out.push({ text: clean });
  };
  let last = 0;
  for (const m of content.matchAll(MARKER)) {
    text(content.slice(last, m.index));
    const key = `${m[1]}:${m[2]}`;
    if (!seen.has(key)) out.push({ kind: m[1] as "figur" | "video", id: m[2] });
    seen.add(key);
    last = m.index + m[0].length;
  }
  text(content.slice(last));
  return out;
}

function MarkdownBlock({ content, pointable }: { content: string; pointable: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const point = useContext(PointingContext);

  // After ReactMarkdown renders, KaTeX renders the math. Display formulas are then tagged with their LaTeX, so the
  // tutor can point at them (pek) and the student can tap one to ask about it.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
        { left: "\\(", right: "\\)", display: false },
        { left: "\\[", right: "\\]", display: true },
      ],
      throwOnError: false,
    });
    for (const display of el.querySelectorAll<HTMLElement>(".katex-display")) {
      const latex = display.querySelector('annotation[encoding="application/x-tex"]')?.textContent?.trim();
      if (!latex) continue;
      display.dataset.formel = formulaKey(latex);
      display.dataset.latex = latex;
      if (pointable) {
        display.setAttribute("role", "button");
        display.setAttribute("title", "Trykk for å spørre om denne formelen");
      }
    }
  }, [content, pointable]);

  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!pointable || !point) return;
    const display = (event.target as HTMLElement).closest<HTMLElement>(".katex-display");
    const latex = display?.dataset.latex;
    if (latex) point({ kind: "pointer", target: "formula", latex });
  };

  return (
    <div
      ref={containerRef}
      onClick={onClick}
      className={`prose prose-sm prose-chat max-w-none overflow-x-auto${pointable && point ? " pekbar" : ""}`}
    >
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{normalizeLatex(content)}</ReactMarkdown>
    </div>
  );
}

function VideoEmbed({ video }: { video: Video }) {
  return (
    <figure className="not-prose my-4 overflow-hidden rounded-2xl border border-[var(--border)]">
      <div className="aspect-video w-full bg-black">
        <iframe
          src={video.url}
          title={video.title}
          allow="encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          loading="lazy"
          className="h-full w-full"
        />
      </div>
      <figcaption className="px-3 py-2 text-xs text-[var(--text-secondary)]">
        {video.title} · NDLA, «{video.page}»
      </figcaption>
    </figure>
  );
}

/**
 * An answer: markdown with KaTeX, and the graphs and videos the tutor placed in it. `pointable` lets the student tap
 * a formula to ask about it (answers from the tutor).
 */
export function MarkdownRenderer({
  content,
  figures,
  videos,
  pointable = false,
}: {
  content: string;
  figures?: Map<string, Figure>;
  videos?: Map<string, Video>;
  pointable?: boolean;
}) {
  return (
    <>
      {splitMarkers(content).map((part, i) => {
        if ("text" in part) return part.text.trim() ? <MarkdownBlock key={i} content={part.text} pointable={pointable} /> : null;
        if (part.kind === "figur") {
          const figure = figures?.get(part.id);
          return figure ? <Graph key={i} figure={figure} /> : null;
        }
        const video = videos?.get(part.id);
        return video ? <VideoEmbed key={i} video={video} /> : null;
      })}
    </>
  );
}
