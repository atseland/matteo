"use client";

import { useRef, type KeyboardEvent } from "react";
import { CurveEquation, MathText } from "@/components/math/Math";
import { curveName, describeGraph, fmtNumber, valueTable } from "@/lib/graph-data";
import type { Figure } from "@/lib/ui-types";
import { COLORS } from "./GraphDrawing";

export const GRAPH_TABS = ["graph", "table", "text"] as const;
export type GraphTab = (typeof GRAPH_TABS)[number];

const NAMES: Record<GraphTab, string> = { graph: "Graf", table: "Tabell", text: "Beskrivelse" };

/** «Graf | Tabell | Beskrivelse»: the same graph three ways. Arrow keys move between the tabs. */
export function GraphTabs({ id, tab, onChange }: { id: string; tab: GraphTab; onChange: (tab: GraphTab) => void }) {
  const buttons = useRef<Partial<Record<GraphTab, HTMLButtonElement | null>>>({});
  const onKey = (event: KeyboardEvent) => {
    const at = GRAPH_TABS.indexOf(tab);
    const to = {
      ArrowLeft: (at + GRAPH_TABS.length - 1) % GRAPH_TABS.length,
      ArrowRight: (at + 1) % GRAPH_TABS.length,
      Home: 0,
      End: GRAPH_TABS.length - 1,
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    onChange(GRAPH_TABS[to]);
    buttons.current[GRAPH_TABS[to]]?.focus();
  };
  return (
    <div
      role="tablist"
      aria-label="Vis grafen som"
      onKeyDown={onKey}
      // Each tab takes the room its word needs, so «Beskrivelse» fits on a phone with large text too.
      className="ml-auto flex w-full gap-1 rounded-xl bg-[var(--tabs-bg)] p-1 text-[0.9375rem] ring-1 ring-inset ring-[var(--tabs-edge)] min-[30rem]:w-auto"
    >
      {GRAPH_TABS.map((name) => (
        <button
          key={name}
          ref={(el) => {
            buttons.current[name] = el;
          }}
          type="button"
          role="tab"
          id={`${id}-tab-${name}`}
          aria-selected={tab === name}
          aria-controls={`${id}-panel-${name}`}
          tabIndex={tab === name ? 0 : -1}
          onClick={() => onChange(name)}
          className={`min-h-11 flex-auto rounded-[9px] px-2 text-[var(--text-primary)] min-[30rem]:px-3.5 ${
            tab === name ? "bg-[var(--tab-selected)] font-semibold shadow-[0_1px_2px_rgba(0,0,0,0.25)] ring-1 ring-[var(--tab-selected-edge)]" : "hover:bg-[var(--surface-tertiary)]"
          }`}
        >
          {NAMES[name]}
        </button>
      ))}
    </div>
  );
}

/** A curve's name in italics, with its variable. */
export function CurveName({ label }: { label: string }) {
  if (label.includes("(")) return <i>{label}</i>;
  return (
    <>
      <i>{label}</i>(<i>x</i>)
    </>
  );
}

/** The curves' values around what the graph is about, from both sides of a hole. */
export function GraphTable({ figure }: { figure: Figure }) {
  const table = valueTable(figure);
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto [contain:inline-size]">
        <table className="w-full border-collapse font-math text-[1.125rem] tabular-nums">
          <caption className="sr-only">
            Verdier av {figure.curves.map((c) => curveName(c.label)).join(", ")} for utvalgte x
          </caption>
          <thead>
            <tr className="border-b border-[var(--border-hover)] text-left">
              <th scope="col" className="px-3 py-1.5 font-semibold">
                <i>x</i>
              </th>
              {figure.curves.map((c) => (
                <th key={c.label} scope="col" className="px-3 py-1.5 font-semibold">
                  <CurveName label={c.label} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr key={row.x} className={`border-b border-[var(--border)] last:border-0${row.special ? " bg-[var(--surface-secondary)]" : ""}`}>
                <th scope="row" className="whitespace-nowrap px-3 py-1.5 text-left font-normal">
                  {/* Enough digits to tell a hole's neighbours from the hole itself. */}
                  {fmtNumber(row.x, 10)}
                </th>
                {row.cells.map((cell, i) => (
                  <td key={i} className="px-3 py-1.5">
                    {cell.kind === "value" ? (
                      <span className="whitespace-nowrap">{cell.text}</span>
                    ) : (
                      <span className="inline-flex items-center gap-2 font-sans text-[0.9375rem]">
                        {cell.kind === "hole" && (
                          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" className="shrink-0">
                            <circle cx="8" cy="8" r="6" fill="none" stroke={COLORS[i % COLORS.length]} strokeWidth="2.5" />
                          </svg>
                        )}
                        {cell.text}
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-sm text-[var(--text-secondary)]">
        {table.exact ? "Regnet ut med CAS. ≈ betyr at tallet er avrundet." : "Omtrentlige verdier, lest av grafen."}
      </p>
    </div>
  );
}

export function GraphDescription({ figure, more }: { figure: Figure; more?: string }) {
  return (
    <div className="flex max-w-[64ch] flex-col gap-2 px-1 py-1 leading-relaxed">
      {[...describeGraph(figure), ...(more ? [more] : [])].map((sentence, i) => (
        <p key={i} className="m-0">
          {[sentence].flat().map((part, j) =>
            typeof part === "string" ? <MathText key={j} text={part} /> : <CurveEquation key={j} {...part} />
          )}
        </p>
      ))}
    </div>
  );
}
