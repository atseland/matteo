"use client";

import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

const LATEX_SAMPLES = [
  {
    label: "Derivative (power rule)",
    md: "If $f(x) = x^3$, then $f'(x) = 3x^2$.",
  },
  {
    label: "Integral",
    md: "$$\\int_0^\\pi \\sin(x)\\, dx = 2$$",
  },
  {
    label: "Fraction and square root",
    md: "The quadratic formula: $$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$",
  },
  {
    label: "Summation",
    md: "$$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$$",
  },
  {
    label: "Limit",
    md: "$$\\lim_{x \\to 0} \\frac{\\sin x}{x} = 1$$",
  },
  {
    label: "Vector notation",
    md: "Given $\\vec{v} = \\begin{pmatrix} 3 \\\\ -2 \\\\ 1 \\end{pmatrix}$, then $|\\vec{v}| = \\sqrt{14}$.",
  },
  {
    label: "Trigonometric identity",
    md: "$$\\sin^2(\\theta) + \\cos^2(\\theta) = 1$$",
  },
  {
    label: "Logarithm",
    md: "$$\\ln(e^x) = x \\quad \\text{and} \\quad \\log_a(b) = \\frac{\\ln b}{\\ln a}$$",
  },
  {
    label: "Matrix determinant",
    md: "$$\\det \\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix} = ad - bc$$",
  },
  {
    label: "Chain rule (R1 level)",
    md: "If $h(x) = f(g(x))$, then $$h'(x) = f'(g(x)) \\cdot g'(x)$$",
  },
  {
    label: "Definite integral with substitution",
    md: "$$\\int_1^e \\frac{\\ln x}{x}\\, dx = \\frac{1}{2}$$",
  },
  {
    label: "Polynomial long expression",
    md: "$$P(x) = a_n x^n + a_{n-1} x^{n-1} + \\cdots + a_1 x + a_0$$",
  },
];

type BackendResult = {
  fts: { query: string; results: string[] }[] | null;
  embedding: {
    dimensions: number;
    latencyMs: number;
    sampleValues: number[];
  } | null;
  errors: string[];
};

export default function SpikePage() {
  const [backendResult, setBackendResult] = useState<BackendResult | null>(
    null
  );
  const [loading, setLoading] = useState(false);

  async function runBackendTests() {
    setLoading(true);
    try {
      const res = await fetch("/api/spike");
      const data = await res.json();
      setBackendResult(data);
    } catch (e) {
      setBackendResult({
        fts: null,
        embedding: null,
        errors: [String(e)],
      });
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl p-8">
      <h1 className="mb-6 text-3xl font-bold">Spike — Validation</h1>

      {/* KaTeX Section */}
      <section className="mb-10">
        <h2 className="mb-4 text-2xl font-semibold">
          1. KaTeX Rendering ({LATEX_SAMPLES.length} samples)
        </h2>
        <div className="space-y-4">
          {LATEX_SAMPLES.map((sample, i) => (
            <div key={i} className="rounded border p-4">
              <p className="mb-1 text-sm font-medium text-gray-500">
                {sample.label}
              </p>
              <ReactMarkdown
                remarkPlugins={[remarkMath]}
                rehypePlugins={[rehypeKatex]}
              >
                {sample.md}
              </ReactMarkdown>
            </div>
          ))}
        </div>
      </section>

      {/* Backend Tests Section */}
      <section className="mb-10">
        <h2 className="mb-4 text-2xl font-semibold">
          2. Norwegian FTS & 3. Embeddings
        </h2>
        <button
          onClick={runBackendTests}
          disabled={loading}
          className="rounded bg-blue-600 px-4 py-2 text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {loading ? "Kjører tester..." : "Kjør backend-tester"}
        </button>

        {backendResult && (
          <div className="mt-4 space-y-6">
            {backendResult.errors.length > 0 && (
              <div className="rounded bg-red-50 p-4 text-red-700">
                <p className="font-semibold">Feil:</p>
                <ul className="list-inside list-disc">
                  {backendResult.errors.map((e, i) => (
                    <li key={i}>{e}</li>
                  ))}
                </ul>
              </div>
            )}

            {backendResult.fts && (
              <div>
                <h3 className="mb-2 text-lg font-semibold">
                  Norwegian FTS Results
                </h3>
                {backendResult.fts.map((q, i) => (
                  <div key={i} className="mb-2 rounded border p-3">
                    <p className="text-sm font-medium">
                      Query: &quot;{q.query}&quot;
                    </p>
                    <p className="text-sm text-gray-600">
                      {q.results.length > 0
                        ? q.results.join(", ")
                        : "Ingen resultater"}
                    </p>
                  </div>
                ))}
              </div>
            )}

            {backendResult.embedding && (
              <div>
                <h3 className="mb-2 text-lg font-semibold">
                  Embedding Results
                </h3>
                <div className="rounded border p-3 text-sm">
                  <p>Dimensions: {backendResult.embedding.dimensions}</p>
                  <p>Latency: {backendResult.embedding.latencyMs}ms</p>
                  <p>
                    Sample values: [
                    {backendResult.embedding.sampleValues
                      .map((v) => v.toFixed(6))
                      .join(", ")}
                    ...]
                  </p>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
