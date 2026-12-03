"use client";

import { useMemo, useState } from "react";
import type { BoardView, FieldView } from "@/lib/board/content";
import { pendingLineViews, readSheetLine } from "@/lib/board/sheet";
import type { ReadingReviewState } from "@/components/canvas/ReadingReview";

type Sheet = Extract<FieldView, { kind: "elevarbeid" }>;

/** The open reading of a photo on the board: the student's sheet that is not approved yet. */
export function openSheet(view: BoardView): Sheet | null {
  return view.fields.find((f): f is Sheet => f.kind === "elevarbeid" && f.source === "bilde" && !f.confirmed) ?? null;
}

/** Whether the board asks the student to approve a reading. */
export const awaitsApproval = (view: BoardView) => Boolean(openSheet(view)?.reading);

/**
 * The board with the student's draft of the sheet in place of the stored reading, drawn here as the server draws an
 * unapproved sheet: no check and no ring (code says nothing about the lines before the student approves them).
 */
export function withDraft(view: BoardView, sheet: Sheet, lines: readonly string[]): BoardView {
  const field: Sheet = { ...sheet, lines: pendingLineViews(sheet.id, lines) };
  return { ...view, fields: view.fields.map((f) => (f.id === sheet.id ? field : f)) };
}

/** The numbers (from 1) of the lines in a draft that can't be read yet. */
export function unreadableLines(lines: readonly string[]): number[] {
  return lines.flatMap((l, i) => (l.trim() && readSheetLine(l).source === null ? [i + 1] : []));
}

type Draft = { key: string; lines: string[]; editing: boolean };

/**
 * The approval of a photo's reading: the student's draft of the lines, drawn on the board as the student types (in
 * the browser; nothing is checked or stored until the student approves), and the approval, tied to this reading's id.
 */
export function useReadingReview(
  view: BoardView,
  busy: boolean,
  onConfirm: ((field: string, reading: string, lines: string[], changed: boolean) => void) | null
): { view: BoardView; review: ReadingReviewState | null } {
  const sheet = openSheet(view);
  const original = useMemo(() => sheet?.lines.map((l) => l.source) ?? [], [sheet]);
  // A new reading (another photo) starts a new draft.
  const key = sheet ? `${sheet.reading ?? sheet.id}:${JSON.stringify(original)}` : "";
  const [draft, setDraft] = useState<Draft | null>(null);
  const current = draft?.key === key ? draft : null;
  const lines = current?.lines ?? original;
  const editing = current?.editing ?? false;
  const changed = lines.length !== original.length || lines.some((l, i) => l.trim() !== original[i]?.trim());
  const board = useMemo(() => (sheet && editing && changed ? withDraft(view, sheet, lines) : view), [view, sheet, editing, changed, lines]);

  if (!sheet?.reading || !onConfirm) return { view, review: null };
  const reading = sheet.reading;
  const set = (next: string[], edit = true) => setDraft({ key, lines: next, editing: edit });
  return {
    view: board,
    review: {
      field: sheet.id,
      lines,
      editing,
      unreadable: unreadableLines(lines),
      busy,
      onEdit: () => set([...lines]),
      onCancel: () => setDraft(null),
      onLine: (i, text) => set(lines.map((l, j) => (j === i ? text : l))),
      onAdd: () => set([...lines, ""]),
      onRemove: (i) => set(lines.filter((_, j) => j !== i)),
      onConfirm: () => onConfirm(sheet.id, reading, lines.map((l) => l.trim()), changed),
    },
  };
}
