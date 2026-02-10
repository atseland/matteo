# KaTeX Math Rendering Reference

> **Version:** 1.0 | **Date:** 2026-02-10 | **For:** Mattelæreren (Math-RAG)

---

## Table of Contents

1. [Executive Summary](#executive-summary)
2. [Full Pipeline Setup](#full-pipeline-setup)
3. [KaTeX Deep Dive](#katex-deep-dive)
4. [Streaming Math Rendering](#streaming-math-rendering)
5. [Security with rehype-sanitize](#security-with-rehype-sanitize)
6. [R1 Math Coverage Test Suite](#r1-math-coverage-test-suite)
7. [CSS Considerations](#css-considerations)
8. [Performance Optimization](#performance-optimization)
9. [Alternative Approaches](#alternative-approaches)
10. [Troubleshooting](#troubleshooting)
11. [References](#references)

---

## Executive Summary

This document provides a comprehensive guide to rendering LaTeX mathematics in the Mattelæreren chat application using the **react-markdown + remark-math + rehype-katex** pipeline. It covers:

- Complete setup with latest package versions
- Handling streaming markdown with partial LaTeX delimiters
- Security considerations with rehype-sanitize
- Test suite for R1-level mathematics (derivatives, integrals, vectors, etc.)
- CSS integration with Next.js and Tailwind
- Performance optimization strategies

**Critical requirement**: The LLM system prompt must instruct models to produce only standard LaTeX syntax. KaTeX handles all rendering without custom CSS or parsing.

**Streaming challenge**: LaTeX delimiters (`$...$`, `$$...$$`) may arrive incomplete during token streaming. Solutions include buffering or re-rendering on each token.

---

## Full Pipeline Setup

### Package Versions (Latest as of Early 2026)

```json
{
  "dependencies": {
    "react-markdown": "^9.0.1",
    "remark-math": "^6.0.0",
    "rehype-katex": "^7.0.1",
    "katex": "^0.16.11",
    "remark-gfm": "^4.0.0",
    "rehype-sanitize": "^6.0.0"
  },
  "devDependencies": {
    "@types/katex": "^0.16.7"
  }
}
```

**Version notes**:
- `react-markdown` v9 uses the latest unified/remark/rehype ecosystem
- `remark-math` v6 supports ESM and latest remark
- `rehype-katex` v7 is compatible with KaTeX 0.16.x
- KaTeX 0.16.11 includes improved rendering and expanded LaTeX support

### Installation

```bash
npm install react-markdown remark-math rehype-katex katex remark-gfm
npm install --save-dev @types/katex
```

### Basic Component Setup

```typescript
// components/MarkdownRenderer.tsx
'use client';

import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import 'katex/dist/katex.min.css';

interface MarkdownRendererProps {
  content: string;
}

export function MarkdownRenderer({ content }: MarkdownRendererProps) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath, remarkGfm]}
      rehypePlugins={[rehypeKatex]}
    >
      {content}
    </ReactMarkdown>
  );
}
```

**Key points**:
- Import KaTeX CSS in the component (or globally in `app/layout.tsx`)
- `remarkMath` parses `$...$` (inline) and `$$...$$` (display) delimiters
- `rehypeKatex` converts math nodes to HTML using KaTeX
- `remarkGfm` adds GitHub Flavored Markdown (tables, strikethrough, etc.)

### Next.js App Router Setup

```typescript
// app/layout.tsx
import type { Metadata } from 'next';
import './globals.css';
import 'katex/dist/katex.min.css';

export const metadata: Metadata = {
  title: 'Mattelæreren',
  description: 'AI-powered math tutor for Norwegian R1 students',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="no">
      <body>{children}</body>
    </html>
  );
}
```

**Why import globally**:
- KaTeX CSS is needed on every page with math rendering
- Single import reduces CSS duplication
- Works with Next.js CSS optimization

---

## KaTeX Deep Dive

### What is KaTeX?

KaTeX is a fast, self-contained JavaScript library for rendering TeX math to HTML. It's:

- **Fast**: Renders complex expressions in milliseconds
- **Self-contained**: No external dependencies after load
- **Server-side compatible**: Can render on both client and server
- **Widely supported**: Used by Khan Academy, Overleaf, and many others

### Supported LaTeX Commands

KaTeX supports a large subset of LaTeX. For R1-level mathematics, coverage is comprehensive.

#### Arithmetic and Algebra

| Command | Output | Notes |
|---------|--------|-------|
| `x + y` | x + y | Basic operations |
| `\frac{a}{b}` | a/b as fraction | Inline and display |
| `\dfrac{a}{b}` | Display-style fraction | Larger, even inline |
| `x^2` | Superscript | Powers |
| `x_i` | Subscript | Indices |
| `\sqrt{x}` | Square root | |
| `\sqrt[n]{x}` | nth root | |
| `\|x\|` or `\lvert x \rvert` | Absolute value | Prefer `\lvert` |

#### Calculus

| Command | Output | Notes |
|---------|--------|-------|
| `f'(x)` | Derivative (prime) | |
| `\frac{dy}{dx}` | Leibniz notation | |
| `\int` | Integral | |
| `\int_a^b` | Definite integral | |
| `\lim_{x \to \infty}` | Limit | |
| `\sum_{i=1}^n` | Summation | |
| `\prod_{i=1}^n` | Product | |
| `\partial` | Partial derivative | |

#### Trigonometry

| Command | Output | Notes |
|---------|--------|-------|
| `\sin(x)` | Sine | Use `\sin`, not `sin` |
| `\cos(x)` | Cosine | |
| `\tan(x)` | Tangent | |
| `\arcsin(x)` | Arcsine | |
| `\sinh(x)` | Hyperbolic sine | |

#### Vectors and Matrices

| Command | Output | Notes |
|---------|--------|-------|
| `\vec{v}` | Vector with arrow | |
| `\mathbf{v}` | Bold vector | Preferred |
| `\begin{pmatrix} a & b \\ c & d \end{pmatrix}` | 2x2 matrix | Parentheses |
| `\begin{bmatrix} a & b \\ c & d \end{bmatrix}` | 2x2 matrix | Brackets |
| `\det(A)` | Determinant | |
| `\|\mathbf{v}\|` | Vector norm | |

#### Greek Letters

| Command | Output | Command | Output |
|---------|--------|---------|--------|
| `\alpha` | α | `\beta` | β |
| `\gamma` | γ | `\delta` | δ |
| `\theta` | θ | `\pi` | π |
| `\lambda` | λ | `\mu` | μ |
| `\Sigma` | Σ | `\Delta` | Δ |

#### Special Functions

| Command | Output | Notes |
|---------|--------|-------|
| `\log(x)` | Logarithm | |
| `\ln(x)` | Natural log | |
| `\exp(x)` or `e^x` | Exponential | |
| `\binom{n}{k}` | Binomial coefficient | |

#### Piecewise Functions

```latex
f(x) = \begin{cases}
  x^2 & \text{if } x \geq 0 \\
  -x & \text{if } x < 0
\end{cases}
```

#### Systems of Equations

```latex
\begin{align}
  x + y &= 5 \\
  2x - y &= 1
\end{align}
```

**Note**: Use `\begin{aligned}` inside `$$...$$` for display mode, or `\begin{align}` (but align is not supported in KaTeX - use `aligned` instead).

### KaTeX Limitations

#### Not Supported

1. **Commutative diagrams**: `\xymatrix`, `tikz-cd` (use dedicated tools)
2. **Advanced spacing**: Some fine-tuning commands
3. **Certain AMS packages**: Not all AMS-LaTeX features
4. **Custom macros in delimiters**: Must be defined globally

#### Workarounds

- **Unsupported commands**: KaTeX will throw an error and display raw LaTeX
- **Fallback**: Wrap KaTeX rendering in error boundary to show raw LaTeX if rendering fails
- **Testing**: Always test LLM output with real KaTeX rendering

### Error Handling

KaTeX throws errors for invalid LaTeX. Handle gracefully:

```typescript
// components/MarkdownRenderer.tsx
'use client';

import ReactMarkdown from 'react-markdown';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { ErrorBoundary } from 'react-error-boundary';
import 'katex/dist/katex.min.css';

function MathErrorFallback({ error, resetErrorBoundary }: any) {
  return (
    <div className="border border-red-300 bg-red-50 p-2 rounded text-sm">
      <p className="text-red-800 font-semibold">Math rendering error:</p>
      <pre className="text-xs text-red-600 overflow-x-auto">{error.message}</pre>
    </div>
  );
}

export function MarkdownRenderer({ content }: { content: string }) {
  return (
    <ErrorBoundary FallbackComponent={MathErrorFallback}>
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
      >
        {content}
      </ReactMarkdown>
    </ErrorBoundary>
  );
}
```

**Alternative**: Configure KaTeX with `throwOnError: false`:

```typescript
import rehypeKatex from 'rehype-katex';

// In component
rehypePlugins={[
  [rehypeKatex, { throwOnError: false, errorColor: '#cc0000' }]
]}
```

This renders invalid LaTeX in red instead of throwing.

### Configuration Options

`rehype-katex` accepts KaTeX options:

```typescript
rehypePlugins={[
  [rehypeKatex, {
    throwOnError: false,       // Don't throw on parse errors
    errorColor: '#cc0000',     // Color for error output
    strict: 'warn',            // Warn on deprecated/unsupported features
    trust: false,              // Disable \url, \href (security)
    macros: {                  // Custom macros
      '\\RR': '\\mathbb{R}',
      '\\NN': '\\mathbb{N}',
    },
  }]
]}
```

**Security note**: Set `trust: false` to prevent potentially dangerous commands like `\url` and `\href` which could be XSS vectors.

---

## Streaming Math Rendering

### The Challenge

When LLM responses stream token-by-token, LaTeX delimiters may arrive incomplete:

```
Token 1: "The derivative is $"
Token 2: "The derivative is $f"
Token 3: "The derivative is $f'"
Token 4: "The derivative is $f'(x"
Token 5: "The derivative is $f'(x)$"
```

If you render after each token, KaTeX will fail until the closing `$` arrives.

### Solution 1: Buffer Until Complete

Wait for closing delimiters before rendering math.

```typescript
// utils/bufferMath.ts
export function hasCompleteDelimiters(text: string): boolean {
  // Count $ delimiters
  const singleDollarCount = (text.match(/(?<!\$)\$(?!\$)/g) || []).length;
  // Count $$ delimiters
  const doubleDollarCount = (text.match(/\$\$/g) || []).length;

  // Even counts mean all delimiters are closed
  return singleDollarCount % 2 === 0 && doubleDollarCount % 2 === 0;
}
```

**Usage in streaming component**:

```typescript
'use client';

import { useState } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';
import { hasCompleteDelimiters } from '@/utils/bufferMath';

export function StreamingMessage({ stream }: { stream: ReadableStream<string> }) {
  const [buffer, setBuffer] = useState('');
  const [displayContent, setDisplayContent] = useState('');

  // Read stream
  useEffect(() => {
    const reader = stream.getReader();

    async function readStream() {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          setDisplayContent(buffer); // Final flush
          break;
        }

        const newBuffer = buffer + value;
        setBuffer(newBuffer);

        // Only update display if delimiters are complete
        if (hasCompleteDelimiters(newBuffer)) {
          setDisplayContent(newBuffer);
        }
      }
    }

    readStream();
  }, [stream]);

  return <MarkdownRenderer content={displayContent} />;
}
```

**Trade-off**: Slight delay in rendering (user doesn't see partial math), but no render errors.

### Solution 2: Re-render on Each Token with Error Suppression

Render after every token, suppress KaTeX errors until complete.

```typescript
'use client';

import { useState, useEffect } from 'react';
import { MarkdownRenderer } from './MarkdownRenderer';

export function StreamingMessage({ stream }: { stream: ReadableStream<string> }) {
  const [content, setContent] = useState('');

  useEffect(() => {
    const reader = stream.getReader();

    async function readStream() {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        setContent(prev => prev + value);
      }
    }

    readStream();
  }, [stream]);

  // Pass content directly, rely on throwOnError: false in KaTeX config
  return <MarkdownRenderer content={content} />;
}
```

**Requirements**:
- KaTeX configured with `throwOnError: false`
- Partial LaTeX displays in red until complete
- User sees incremental rendering

**Trade-off**: User sees error-colored partial math, but gets immediate feedback.

### Solution 3: Hybrid Approach (Recommended)

Buffer math, stream non-math content.

```typescript
// utils/streamMathParser.ts
export function splitMathAndText(markdown: string) {
  const segments: { type: 'text' | 'math'; content: string; complete: boolean }[] = [];

  // Regex to split on $...$ and $$...$$
  const mathRegex = /(\$\$[\s\S]*?\$\$|\$[^\$\n]*?\$)/g;
  let lastIndex = 0;
  let match;

  while ((match = mathRegex.exec(markdown)) !== null) {
    // Text before math
    if (match.index > lastIndex) {
      segments.push({
        type: 'text',
        content: markdown.slice(lastIndex, match.index),
        complete: true,
      });
    }

    // Math segment
    segments.push({
      type: 'math',
      content: match[0],
      complete: true,
    });

    lastIndex = match.index + match[0].length;
  }

  // Remaining text (may include incomplete math)
  if (lastIndex < markdown.length) {
    const remaining = markdown.slice(lastIndex);
    segments.push({
      type: 'text',
      content: remaining,
      complete: !remaining.includes('$'), // Check if incomplete math
    });
  }

  return segments;
}
```

**Usage**: Render complete segments immediately, buffer incomplete math.

---

## Security with rehype-sanitize

### The Problem

User-generated content (even from LLMs) must be sanitized to prevent XSS attacks. However, `rehype-sanitize` can strip attributes needed by KaTeX.

### Solution: Custom Sanitize Schema

```typescript
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { deepmerge } from 'deepmerge-ts'; // npm install deepmerge-ts

// Custom schema allowing KaTeX classes and styles
const katexSchema = deepmerge(defaultSchema, {
  attributes: {
    '*': ['className'],
    span: ['style'], // KaTeX uses inline styles for positioning
    div: ['className', 'style'],
  },
  tagNames: [...(defaultSchema.tagNames || []), 'math', 'semantics', 'mrow', 'msup', 'mi', 'mn', 'mo'],
});

// In component
rehypePlugins={[
  [rehypeKatex, { throwOnError: false }],
  [rehypeSanitize, katexSchema],
]}
```

**Critical order**: `rehypeKatex` must run BEFORE `rehypeSanitize`. Otherwise, KaTeX output gets stripped.

### Trade-offs

| Approach | Security | Functionality |
|----------|----------|---------------|
| No sanitization | Low | Full |
| Default rehype-sanitize | High | Breaks KaTeX |
| Custom schema (above) | Medium-High | Full KaTeX |
| KaTeX with `trust: false` | High | No `\url`, `\href` |

**Recommendation**: Use custom schema + `trust: false` in KaTeX config.

### Testing Sanitization

Test with potentially dangerous input:

```typescript
const testInput = `
# Test
<script>alert('XSS')</script>
$$\\text{Math: } \\href{javascript:alert('XSS')}{Click me}$$
`;
```

Expected output:
- `<script>` tag removed
- `\href` fails (KaTeX error) if `trust: false`
- Math renders safely

---

## R1 Math Coverage Test Suite

### Test Cases

Create a test document with all R1-level LaTeX expressions to verify rendering.

```typescript
// tests/katexCoverage.test.tsx
import { render } from '@testing-library/react';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';

const testCases = [
  {
    name: 'Inline math',
    input: 'The derivative is $f\'(x)$.',
    shouldContain: '<span class="katex">',
  },
  {
    name: 'Display math',
    input: '$$\\int_0^1 x^2 dx = \\frac{1}{3}$$',
    shouldContain: '<span class="katex-display">',
  },
  {
    name: 'Fractions',
    input: '$\\frac{dy}{dx}$ and $\\dfrac{a}{b}$',
  },
  {
    name: 'Derivatives',
    input: '$f\'(x)$, $\\frac{d}{dx}(x^2)$, $\\frac{dy}{dx}$',
  },
  {
    name: 'Integrals',
    input: '$\\int x dx$, $\\int_0^\\infty e^{-x} dx$',
  },
  {
    name: 'Summations',
    input: '$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$',
  },
  {
    name: 'Limits',
    input: '$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$',
  },
  {
    name: 'Trigonometry',
    input: '$\\sin(x)$, $\\cos(x)$, $\\tan(x)$, $\\arcsin(x)$',
  },
  {
    name: 'Logarithms',
    input: '$\\log(x)$, $\\ln(x)$, $\\log_2(8) = 3$',
  },
  {
    name: 'Exponentials',
    input: '$e^x$, $2^n$, $\\exp(x)$',
  },
  {
    name: 'Absolute value',
    input: '$|x|$, $\\lvert x \\rvert$',
  },
  {
    name: 'Square root',
    input: '$\\sqrt{x}$, $\\sqrt[3]{8}$',
  },
  {
    name: 'Vectors',
    input: '$\\mathbf{v}$, $\\vec{a}$, $\\|\\mathbf{v}\\|$',
  },
  {
    name: 'Matrices',
    input: `$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$`,
  },
  {
    name: 'Piecewise functions',
    input: `$$f(x) = \\begin{cases} x^2 & x \\geq 0 \\\\ -x & x < 0 \\end{cases}$$`,
  },
  {
    name: 'Systems of equations',
    input: `$$\\begin{aligned} x + y &= 5 \\\\ 2x - y &= 1 \\end{aligned}$$`,
  },
  {
    name: 'Greek letters',
    input: '$\\alpha, \\beta, \\gamma, \\theta, \\pi, \\lambda$',
  },
  {
    name: 'Subscripts and superscripts',
    input: '$x_i$, $x^2$, $a_1^2 + a_2^2$',
  },
];

describe('KaTeX R1 Coverage', () => {
  testCases.forEach(({ name, input, shouldContain }) => {
    it(`renders ${name}`, () => {
      const { container } = render(<MarkdownRenderer content={input} />);
      expect(container.innerHTML).toContain(shouldContain || 'katex');
    });
  });
});
```

### Manual Visual Test Page

Create a page to visually verify all math:

```typescript
// app/test/katex/page.tsx
import { MarkdownRenderer } from '@/components/MarkdownRenderer';

const testMarkdown = `
# KaTeX R1 Coverage Test

## Derivatives

- Inline: $f'(x)$
- Leibniz: $\\frac{dy}{dx}$
- Chain rule: $\\frac{d}{dx}[f(g(x))] = f'(g(x)) \\cdot g'(x)$

## Integrals

$$\\int_0^1 x^2 dx = \\left[ \\frac{x^3}{3} \\right]_0^1 = \\frac{1}{3}$$

## Fractions

Inline: $\\frac{a}{b}$, Display-style: $\\dfrac{a}{b}$

## Summations

$$\\sum_{i=1}^n i = \\frac{n(n+1)}{2}$$

## Limits

$$\\lim_{x \\to \\infty} \\frac{1}{x} = 0$$

## Trigonometry

$$\\sin(x), \\cos(x), \\tan(x), \\arcsin(x), \\sinh(x)$$

## Vectors

$$\\mathbf{v} = \\begin{pmatrix} 1 \\\\ 2 \\\\ 3 \\end{pmatrix}, \\quad \\|\\mathbf{v}\\| = \\sqrt{1^2 + 2^2 + 3^2}$$

## Matrices

$$A = \\begin{bmatrix} a & b \\\\ c & d \\end{bmatrix}, \\quad \\det(A) = ad - bc$$

## Piecewise Functions

$$f(x) = \\begin{cases}
  x^2 & \\text{if } x \\geq 0 \\\\
  -x & \\text{if } x < 0
\\end{cases}$$

## Systems of Equations

$$\\begin{aligned}
  x + y &= 5 \\\\
  2x - y &= 1
\\end{aligned}$$

## Greek Letters

$$\\alpha, \\beta, \\gamma, \\delta, \\theta, \\pi, \\lambda, \\mu, \\Sigma, \\Delta$$

## Logarithms

$$\\log(x), \\ln(x), \\log_2(8) = 3$$

## Exponentials

$$e^x, 2^n, \\exp(x)$$

## Absolute Value

$$|x|, \\lvert x \\rvert$$

## Square Root

$$\\sqrt{x}, \\sqrt[3]{27} = 3$$
`;

export default function KatexTestPage() {
  return (
    <div className="container mx-auto p-8 max-w-3xl">
      <MarkdownRenderer content={testMarkdown} />
    </div>
  );
}
```

Access at `http://localhost:3000/test/katex` to visually verify all rendering.

---

## CSS Considerations

### KaTeX CSS with Tailwind

KaTeX CSS uses specific class names and may conflict with Tailwind's reset.

#### Import Order

```typescript
// app/globals.css
@tailwind base;
@tailwind components;
@tailwind utilities;

/* Import KaTeX AFTER Tailwind to avoid resets */
@import 'katex/dist/katex.min.css';
```

Alternatively, import in `layout.tsx`:

```typescript
// app/layout.tsx
import './globals.css';
import 'katex/dist/katex.min.css';
```

#### Known Conflicts

1. **Font size**: Tailwind's `text-base` may override KaTeX sizing. Wrap math in a container without text utilities.
2. **Line height**: Tailwind's `leading-*` can break vertical spacing in display math.

**Solution**: Isolate math rendering:

```typescript
// components/MarkdownRenderer.tsx
<div className="prose prose-slate max-w-none">
  <ReactMarkdown
    remarkPlugins={[remarkMath]}
    rehypePlugins={[rehypeKatex]}
  >
    {content}
  </ReactMarkdown>
</div>
```

Tailwind's `prose` plugin handles typography and avoids conflicts.

### Font Loading

KaTeX includes its own fonts (KaTeX_Main, KaTeX_Math, etc.). These load automatically via the CSS file.

**Performance tip**: Fonts are already optimized. No need to self-host unless offline support required.

### Dark Mode

KaTeX renders black math on transparent background. For dark mode:

```css
/* app/globals.css */
@media (prefers-color-scheme: dark) {
  .katex {
    color: #e4e4e7; /* Tailwind zinc-200 */
  }

  .katex .mord {
    color: #e4e4e7;
  }

  .katex .mbin, .katex .mrel {
    color: #a1a1aa; /* Operators slightly dimmed */
  }
}
```

Or use Tailwind's dark mode:

```css
.dark .katex {
  @apply text-zinc-200;
}
```

### Custom Styling

Override KaTeX classes carefully:

```css
/* Increase display math size */
.katex-display {
  font-size: 1.2em;
  margin: 1.5em 0;
}

/* Custom fraction bar thickness */
.katex .frac-line {
  border-bottom-width: 0.08em;
}
```

**Warning**: KaTeX layout is precise. Changing `font-size`, `padding`, or `margin` inside `.katex` can break alignment.

---

## Performance Optimization

### Bundle Size Impact

| Package | Minified + Gzipped |
|---------|-------------------|
| `katex` | ~90 KB |
| `react-markdown` | ~25 KB |
| `remark-math` | ~5 KB |
| `rehype-katex` | ~3 KB |
| **Total** | ~123 KB |

KaTeX fonts add ~150 KB (loaded separately, cached).

### Lazy Loading

For apps where not all pages use math:

```typescript
// components/MarkdownRenderer.tsx
import dynamic from 'next/dynamic';

const MarkdownRenderer = dynamic(
  () => import('./MarkdownRendererImpl').then(mod => mod.MarkdownRendererImpl),
  { ssr: true }
);

export { MarkdownRenderer };
```

This code-splits the markdown renderer, reducing initial bundle.

### Server-Side Rendering (SSR)

KaTeX works in SSR. Render markdown on the server for faster initial paint:

```typescript
// app/chat/[id]/page.tsx
import { MarkdownRenderer } from '@/components/MarkdownRenderer';

async function getMessage(id: string) {
  // Fetch message from DB
  return { content: '$$\\int_0^1 x dx = \\frac{1}{2}$$' };
}

export default async function MessagePage({ params }: { params: { id: string } }) {
  const message = await getMessage(params.id);

  return <MarkdownRenderer content={message.content} />;
}
```

Math renders on server, sent as HTML to client (no flash of unstyled content).

### Caching Rendered Output

For static content (e.g., knowledge base articles), pre-render and cache:

```typescript
import { cache } from 'react';
import { renderToString } from 'react-dom/server';
import { MarkdownRenderer } from '@/components/MarkdownRenderer';

const getCachedMarkdown = cache((content: string) => {
  return renderToString(<MarkdownRenderer content={content} />);
});
```

### Reduce Re-renders

If markdown content doesn't change, memoize:

```typescript
import { memo } from 'react';

export const MarkdownRenderer = memo(({ content }: { content: string }) => {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkMath]}
      rehypePlugins={[rehypeKatex]}
    >
      {content}
    </ReactMarkdown>
  );
});
```

---

## Alternative Approaches

### react-katex

`react-katex` provides direct React components for KaTeX rendering.

**Installation**:
```bash
npm install react-katex katex
```

**Usage**:
```typescript
import { InlineMath, BlockMath } from 'react-katex';
import 'katex/dist/katex.min.css';

function Example() {
  return (
    <div>
      <p>Inline: <InlineMath math="f'(x)" /></p>
      <BlockMath math="\int_0^1 x dx = \frac{1}{2}" />
    </div>
  );
}
```

#### Comparison

| Feature | react-markdown + remark-math | react-katex |
|---------|------------------------------|-------------|
| Input format | Markdown string | Separate LaTeX strings |
| Use case | LLM output (Markdown + LaTeX) | Programmatic math rendering |
| Flexibility | High (handles full Markdown) | Low (math only) |
| Bundle size | Larger (~123 KB) | Smaller (~93 KB) |
| Streaming | Complex (delimiter buffering) | Simple (direct control) |

#### When to Use Which

- **react-markdown pipeline**: LLM-generated markdown with embedded math (our use case)
- **react-katex**: Manually constructed math (e.g., interactive calculators, formula editors)

### MathJax (Alternative Library)

MathJax is another LaTeX renderer. Comparison with KaTeX:

| Feature | KaTeX | MathJax |
|---------|-------|---------|
| Speed | Faster | Slower |
| LaTeX coverage | Good (most common) | Excellent (nearly complete) |
| Bundle size | Smaller (~90 KB) | Larger (~200 KB) |
| Browser support | Modern | Wider (legacy support) |
| Community | Large | Very large |

**Recommendation**: Use KaTeX for Mattelæreren. It's faster and R1 math is well-covered.

---

## Troubleshooting

### Common Issues

#### 1. "Undefined control sequence" Error

**Cause**: LaTeX command not supported by KaTeX.

**Solution**: Check [KaTeX support table](https://katex.org/docs/support_table.html). Use alternative command or configure `throwOnError: false`.

#### 2. Math Not Rendering

**Checklist**:
- KaTeX CSS imported?
- `remark-math` before `rehype-katex` in plugins array?
- Delimiters correct (`$...$` inline, `$$...$$` display)?
- Check browser console for errors

#### 3. Styling Conflicts with Tailwind

**Solution**: Use Tailwind's `prose` plugin or isolate math rendering in a container without text utilities.

#### 4. Slow Initial Render

**Cause**: Large bundle size.

**Solution**: Use dynamic imports, SSR, or lazy load markdown renderer.

#### 5. Dark Mode Math Invisible

**Cause**: Black text on dark background.

**Solution**: Override `.katex` color in dark mode (see [CSS Considerations](#dark-mode)).

#### 6. Streaming Shows Partial Math Errors

**Cause**: Incomplete delimiters during streaming.

**Solution**: Implement buffering strategy (see [Streaming Math Rendering](#streaming-math-rendering)).

#### 7. `rehype-sanitize` Strips Math

**Cause**: Default schema doesn't allow KaTeX attributes.

**Solution**: Use custom schema (see [Security with rehype-sanitize](#security-with-rehype-sanitize)).

### Debugging Tips

1. **Test with static content first**: Verify KaTeX works before adding streaming.
2. **Check LLM output**: Log raw markdown to verify correct delimiters.
3. **Use error boundaries**: Catch rendering errors gracefully.
4. **Browser DevTools**: Inspect rendered HTML to see KaTeX output.
5. **Test page**: Create a dedicated test page with all R1 math (see [R1 Math Coverage Test Suite](#manual-visual-test-page)).

---

## LLM System Prompt Guidelines

To ensure reliable KaTeX rendering, instruct LLMs as follows:

```
You are a math tutor for Norwegian R1 students. When providing answers:

1. Use standard LaTeX syntax for mathematics
2. Inline math: wrap in single dollar signs $...$
3. Display math: wrap in double dollar signs $$...$$
4. Use only LaTeX commands supported by KaTeX (standard TeX/LaTeX)
5. Do NOT use:
   - Custom rendering instructions
   - HTML for math formatting
   - Non-standard delimiters
   - TikZ or advanced packages
6. Prefer:
   - \frac{}{} for fractions
   - \begin{aligned} for multi-line equations
   - \text{} for text inside math
   - Standard function names: \sin, \cos, \log, \ln
7. For piecewise functions, use \begin{cases} ... \end{cases}
8. For matrices, use \begin{pmatrix} or \begin{bmatrix}
```

**Example good output**:
```
Den deriverte av $f(x) = x^2$ er $f'(x) = 2x$.

Generelt:
$$\frac{d}{dx}(x^n) = nx^{n-1}$$
```

**Example bad output** (avoid):
```
Den deriverte av <math>x^2</math> er 2x.  <!-- HTML, not LaTeX -->
[f'(x) = 2x]  <!-- Non-standard delimiters -->
```

---

## References

### Documentation

1. **KaTeX**: [https://katex.org/docs/supported.html](https://katex.org/docs/supported.html)
2. **react-markdown**: [https://github.com/remarkjs/react-markdown](https://github.com/remarkjs/react-markdown)
3. **remark-math**: [https://github.com/remarkjs/remark-math](https://github.com/remarkjs/remark-math)
4. **rehype-katex**: [https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex](https://github.com/remarkjs/remark-math/tree/main/packages/rehype-katex)
5. **rehype-sanitize**: [https://github.com/rehypejs/rehype-sanitize](https://github.com/rehypejs/rehype-sanitize)

### Useful Resources

- **KaTeX Support Table**: [https://katex.org/docs/support_table.html](https://katex.org/docs/support_table.html) (check command support)
- **Tailwind Typography**: [https://tailwindcss.com/docs/typography-plugin](https://tailwindcss.com/docs/typography-plugin)
- **Vercel AI SDK Streaming**: [https://sdk.vercel.ai/docs/ai-sdk-ui/streaming](https://sdk.vercel.ai/docs/ai-sdk-ui/streaming)

### Community Examples

- **Khan Academy**: Uses KaTeX extensively in their learning platform
- **Overleaf**: Real-time LaTeX rendering (uses custom renderer, but KaTeX-inspired)
- **GitHub Discussions/Issues**: Many Next.js + KaTeX + streaming examples

---

## Summary and Recommendations

For **Mattelæreren**:

1. **Use the react-markdown + remark-math + rehype-katex pipeline** for markdown-embedded LaTeX
2. **Configure KaTeX with `throwOnError: false`** to handle partial streaming gracefully
3. **Implement buffering for streaming math** to avoid showing incomplete delimiters
4. **Use custom rehype-sanitize schema** to allow KaTeX attributes while maintaining security
5. **Import KaTeX CSS globally** in `app/layout.tsx`
6. **Test all R1 math** with the provided test suite (derivatives, integrals, vectors, etc.)
7. **Use Tailwind's `prose` plugin** to avoid CSS conflicts
8. **Implement dark mode color overrides** for `.katex` class
9. **Instruct LLMs explicitly** to use standard LaTeX syntax only
10. **Create an error boundary** to catch and display rendering errors gracefully

**Critical success factor**: All R1-level mathematics must render correctly. The provided test suite covers derivatives, integrals, fractions, summations, vectors, matrices, trigonometric functions, limits, logarithms, absolute values, piecewise functions, and systems of equations.

---

**Next steps**: Implement the `MarkdownRenderer` component with the recommended configuration, create the KaTeX test page, and verify all R1 math expressions render correctly before integrating into the chat interface.
