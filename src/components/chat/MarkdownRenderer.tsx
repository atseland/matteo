"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import katex from "katex";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import "katex/dist/katex.min.css";
import { isAllowedVideoUrl } from "@/lib/video-hosts";
import { formulaKey, MARKER, type Figure, type Video } from "@/lib/ui-types";
import { BoardMention } from "@/components/board/BoardMention";
import { Graph } from "./Graph";
import { PointingContext } from "./pointing";
import { remarkYourTurn, YOUR_TURN_CLASS } from "./your-turn";

/**
 * Pre-process LLM output so that LaTeX delimiters survive markdown parsing.
 *
 * ReactMarkdown interprets \[ as an escaped bracket (just "["), so we must
 * convert \[...\] and \(...\) to $$...$$ and $...$ BEFORE markdown processing.
 */
export function normalizeLatex(text: string): string {
  // Display math: \[...\] → $$...$$  (handles multi-line)
  let result = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, math) => `$$${math}$$`);
  // Inline math: \(...\) → $...$
  result = result.replace(/\\\(([\s\S]*?)\\\)/g, (_, math) => `$${math}$`);
  return closeOpenDisplayMath(result);
}

/**
 * While an answer streams, a display formula can be open ("$$\nf(x) = "). Markdown would treat everything after it as
 * math, so the unmatched $$ is escaped and shows as text until its closing $$ arrives. An open single $ needs nothing:
 * remark-math leaves it as text.
 */
function closeOpenDisplayMath(text: string): string {
  const opens = [...text.matchAll(/(?<!\\)\$\$/g)];
  if (opens.length % 2 === 0) return text;
  const last = opens[opens.length - 1].index;
  return `${text.slice(0, last)}\\$\\$${text.slice(last + 2)}`;
}

/** Whether LaTeX has a `\\` or `&` outside any braces. */
function topLevel(latex: string, token: "\\\\" | "&"): boolean {
  let depth = 0;
  for (let i = 0; i < latex.length; i++) {
    const c = latex[i];
    if (c === "\\") {
      if (token === "\\\\" && latex[i + 1] === "\\" && depth === 0) return true;
      i++; // skip the escaped character: \{, \}, \&, \\
    } else if (c === "{") depth++;
    else if (c === "}") depth--;
    else if (c === token && depth === 0) return true;
  }
  return false;
}

/**
 * KaTeX ignores `\\` in a display formula outside an environment, so "f(x) = … \\ f'(x) = …" ends up on one line.
 * Several equations without an environment are stacked: aligned when they use `&`, centred (gathered) otherwise.
 */
export function stackLines(latex: string): string {
  if (/\\begin\{/.test(latex) || !topLevel(latex, "\\\\")) return latex;
  const env = topLevel(latex, "&") ? "aligned" : "gathered";
  return `\\begin{${env}}${latex.replace(/(\\\\\s*)+$/, "")}\\end{${env}}`;
}

/** The lines of a stacked formula side by side, for one-line places like the pointer chip. */
export function joinLines(latex: string): string {
  if (/\\begin\{/.test(latex) || !topLevel(latex, "\\\\")) return latex;
  return latex.replace(/(\\\\\s*)+$/, "").replace(/\\\\/g, "\\qquad ").replace(/&/g, "");
}

const KATEX_OPTIONS = { throwOnError: false, strict: "ignore" } as const;

/** Anything in double brackets that isn't a marker the server placed: models sometimes imitate one ("[[g1]]"). */
const STRAY_MARKER = /\[\[[\w:.-]{1,40}\]\]/g;

type MarkerKind = "figur" | "video" | "tavle";

/**
 * Text and the figures, videos and board mentions placed in it ([[figur:g1]], [[video:v1]], [[tavle:t-…]]), in
 * order. Each is shown once, where it was first placed, and other double-bracket tokens are dropped.
 */
export function splitMarkers(content: string): ({ text: string } | { kind: MarkerKind; id: string })[] {
  const out: ({ text: string } | { kind: MarkerKind; id: string })[] = [];
  const seen = new Set<string>();
  const text = (t: string) => {
    const clean = t.replace(STRAY_MARKER, "");
    if (clean) out.push({ text: clean });
  };
  let last = 0;
  for (const m of content.matchAll(MARKER)) {
    text(content.slice(last, m.index));
    const key = `${m[1]}:${m[2]}`;
    if (!seen.has(key)) out.push({ kind: m[1] as MarkerKind, id: m[2] });
    seen.add(key);
    last = m.index + m[0].length;
  }
  text(content.slice(last));
  return out;
}

type MdNode = {
  type: string;
  value?: string;
  position?: { start: { offset?: number } };
  data?: { hProperties?: Record<string, unknown> };
  children?: MdNode[];
};

/**
 * `$$x$$` inside a line is inline math to remark-math, but the tutor (and the pek tool) mean a display formula. Such
 * formulas are marked so they render as display math.
 */
function remarkInlineDisplayMath() {
  return (tree: MdNode, file: { value: unknown }) => {
    const source = String(file.value);
    const walk = (node: MdNode) => {
      if (node.type === "inlineMath" && source.startsWith("$$", node.position?.start.offset ?? -1)) {
        node.data = { ...node.data, hProperties: { className: ["language-math", "math-inline", "math-display"] } };
      }
      node.children?.forEach(walk);
    };
    walk(tree);
  };
}

const TRIVIAL = /^\s*(-?[\d.,]+|[a-zA-Z])\s*$/;

/** How a formula asks: set when the student can point at formulas in this answer. */
const AskContext = createContext<((latex: string) => void) | null>(null);

const asButton = (latex: string, ask: (latex: string) => void) => ({
  role: "button",
  tabIndex: 0,
  "aria-label": `Spør om formelen ${latex.length > 80 ? `${latex.slice(0, 80)}…` : latex}`,
  onClick: () => ask(latex),
  onKeyDown: (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    ask(latex);
  },
});

/**
 * A formula, rendered by KaTeX while React renders (never by changing the DOM afterwards, which React would not
 * know about). data-formel / data-latex let the tutor's pek light it up; when the answer is pointable, the student
 * can click it, or focus it and press Enter, to ask about it.
 */
function Formula({ latex, display }: { latex: string; display: boolean }) {
  const ask = useContext(AskContext);
  const html = useMemo(
    () => katex.renderToString(display ? stackLines(latex) : latex, { ...KATEX_OPTIONS, displayMode: display }),
    [latex, display]
  );
  // A lone number or letter ("$4$", "$x$") is not worth a stop in the tab order; anything more can be asked about.
  const pointable = ask && (display || !TRIVIAL.test(latex));
  const props = { "data-formel": formulaKey(latex), "data-latex": latex, ...(pointable ? asButton(latex, ask) : {}) };
  if (!display) {
    return (
      <span className="formel formel-inline" {...props}>
        <span dangerouslySetInnerHTML={{ __html: html }} />
      </span>
    );
  }
  return (
    <span className="formel formel-display" {...props}>
      <ScrollEdges html={html} />
      {ask && (
        <span className="formel-hint" aria-hidden="true">
          <AskIcon />
          <span className="formel-hint-text">Spør om denne</span>
        </span>
      )}
    </span>
  );
}

/** A wide formula scrolls sideways; a soft shadow at an edge says there is more that way. */
function ScrollEdges({ html }: { html: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setEdges((e) => (e.left === left && e.right === right ? e : { left, right }));
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, html]);
  return (
    <span className="formel-scroll-wrap" data-more-left={edges.left || undefined} data-more-right={edges.right || undefined}>
      <span ref={ref} className="formel-scroll" onScroll={measure} dangerouslySetInnerHTML={{ __html: html }} />
    </span>
  );
}

function AskIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
      <path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.5-2.2 2-2.2 2" />
      <path d="M12 15.5h.01" />
    </svg>
  );
}

type HastNode = { type: string; tagName?: string; value?: string; properties?: { className?: unknown }; children?: HastNode[] };

const classesOf = (node?: HastNode) => (Array.isArray(node?.properties?.className) ? (node.properties.className as string[]) : []);
const textOf = (node: HastNode): string => node.value ?? (node.children ?? []).map(textOf).join("");

/** A path on this origin under /api/images/ (not protocol-relative, no way out of the folder). */
export function isOwnImage(src: string): boolean {
  return /^\/api\/images\/[\w-]+(\?[\w=&-]*)?$/.test(src);
}

/** The student's next step (see ./your-turn.ts), as a block with its own heading. */
function YourTurn({ children }: { children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className={`${YOUR_TURN_CLASS} rounded-2xl bg-[var(--accent-light)] px-4 py-3 sm:px-5 sm:py-4`}>
      <h2 id={heading}>Din tur</h2>
      {children}
    </section>
  );
}

const components: Components = {
  // GFM footnotes are sections too.
  section({ node, children, ...rest }) {
    if (classesOf(node as HastNode | undefined).includes(YOUR_TURN_CLASS)) return <YourTurn>{children}</YourTurn>;
    return <section {...rest}>{children}</section>;
  },
  // Display math from remark-math is <pre><code class="math-display">; it becomes a formula, not a code block.
  pre({ node, children, ...rest }) {
    const code = (node?.children as HastNode[] | undefined)?.find((c) => c.type === "element");
    if (code?.tagName === "code" && classesOf(code).includes("math-display")) {
      return <Formula latex={textOf(code).trim()} display />;
    }
    return <pre {...rest}>{children}</pre>;
  },
  code({ node, className, children, ...rest }) {
    const classes = classesOf(node as HastNode | undefined);
    if (classes.includes("math-inline")) {
      return <Formula latex={textOf(node as HastNode).trim()} display={classes.includes("math-display")} />;
    }
    return (
      <code className={className} {...rest}>
        {children}
      </code>
    );
  },
  // An image in a model answer loads only from this app (an uploaded photo); anywhere else it would leak the
  // student's IP address to whoever the model (or a prompt injection) names. Others show as their alt text.
  img({ node, src, alt }) {
    void node;
    if (typeof src === "string" && isOwnImage(src)) {
      // eslint-disable-next-line @next/next/no-img-element
      return <img src={src} alt={alt ?? ""} loading="lazy" className="max-w-full rounded-lg" />;
    }
    return <span className="text-[var(--text-secondary)]">{alt ? `[bilde: ${alt}]` : "[bilde]"}</span>;
  },
  // Wide tables scroll on their own, so the answer itself needs no scroll box (which would clip the formula hints).
  table(props) {
    const { node, ...rest } = props;
    void node;
    return (
      <div className="overflow-x-auto [contain:inline-size]">
        <table {...rest} />
      </div>
    );
  },
};

const remarkPlugins = [remarkGfm, remarkMath, remarkInlineDisplayMath];

function MarkdownBlock({
  content,
  pointable,
  yourTurn,
}: {
  content: string;
  pointable: boolean;
  /** Set when «Din tur» gets its own block; `continues` when a graph or video follows this text. */
  yourTurn?: { continues: boolean };
}) {
  const point = useContext(PointingContext);
  const ask = useMemo(
    () => (pointable && point ? (latex: string) => point({ kind: "pointer", target: "formula", latex }) : null),
    [pointable, point]
  );
  return (
    <AskContext.Provider value={ask}>
      <div className={`prose prose-sm prose-chat max-w-none${ask ? " pekbar" : ""}`}>
        <ReactMarkdown
          remarkPlugins={yourTurn ? [...remarkPlugins, [remarkYourTurn, yourTurn]] : remarkPlugins}
          components={components}
        >
          {normalizeLatex(content)}
        </ReactMarkdown>
      </div>
    </AskContext.Provider>
  );
}

function VideoEmbed({ video }: { video: Video }) {
  // The tutor can only place videos it was given, but nothing outside the allowed hosts is ever framed.
  if (!isAllowedVideoUrl(video.url)) return null;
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
 * a formula to ask about it (answers from the tutor), and `yourTurn` shows its «Din tur» paragraph as a block.
 */
export function MarkdownRenderer({
  content,
  figures,
  videos,
  pointable = false,
  yourTurn = false,
}: {
  content: string;
  figures?: Map<string, Figure>;
  videos?: Map<string, Video>;
  pointable?: boolean;
  yourTurn?: boolean;
}) {
  const parts: ReactNode[] = splitMarkers(content).map((part, i, all) => {
    if ("text" in part) {
      if (!part.text.trim()) return null;
      const turn = yourTurn ? { continues: i < all.length - 1 } : undefined;
      return <MarkdownBlock key={i} content={part.text} pointable={pointable} yourTurn={turn} />;
    }
    if (part.kind === "figur") {
      const figure = figures?.get(part.id);
      return figure ? <Graph key={i} figure={figure} /> : null;
    }
    // The board itself is beside the conversation; the answer says so where the tutor wrote on it.
    if (part.kind === "tavle") return <BoardMention key={i} id={part.id} />;
    const video = videos?.get(part.id);
    return video ? <VideoEmbed key={i} video={video} /> : null;
  });
  return <>{parts}</>;
}
