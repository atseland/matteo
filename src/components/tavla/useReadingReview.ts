"use client";

import { useEffect, useMemo, useState } from "react";
import type { BoardView, FieldView, MarkView } from "@/lib/board/content";
import type { ReadingReviewState } from "@/components/canvas/ReadingReview";

type Sheet = Extract<FieldView, { kind: "elevarbeid" }>;

/** How long typing pauses before code checks the lines again. */
const CHECK_DELAY_MS = 450;

/** The open reading of a photo on the board: the student's sheet that is not confirmed yet. */
export function openSheet(view: BoardView): Sheet | null {
  return view.fields.find((f): f is Sheet => f.kind === "elevarbeid" && f.source === "bilde" && !f.confirmed) ?? null;
}

/** The board with the sheet as the student corrected it and code checked it, in place of the stored one. */
export function withPreview(view: BoardView, preview: { field: FieldView; marks: MarkView[] } | null): BoardView {
  if (!preview) return view;
  const ring = `kode-${preview.field.id}`;
  return {
    ...view,
    fields: view.fields.map((f) => (f.id === preview.field.id ? preview.field : f)),
    marks: [...view.marks.filter((m) => m.id !== ring), ...preview.marks],
  };
}

type Draft = { key: string; lines: string[]; editing: boolean };
type Preview = { key: string; lines: string; field: FieldView; marks: MarkView[] };

/**
 * The approval of a photo's reading: the student's draft of the lines, code's check of them after each pause in
 * typing (POST /api/conversations/[id]/avlesning, which stores nothing), and the board as the draft makes it.
 */
export function useReadingReview(
  conversationId: string,
  view: BoardView,
  busy: boolean,
  onConfirm: ((field: string, lines: string[], changed: boolean) => void) | null
): { view: BoardView; review: ReadingReviewState | null } {
  const sheet = openSheet(view);
  const original = useMemo(() => sheet?.lines.map((l) => l.source) ?? [], [sheet]);
  // A new reading (another photo) starts a new draft.
  const key = sheet ? `${sheet.id}:${JSON.stringify(original)}` : "";
  const [draft, setDraft] = useState<Draft | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [checking, setChecking] = useState(false);
  const current = draft?.key === key ? draft : null;
  const lines = current?.lines ?? original;
  const editing = current?.editing ?? false;
  const changed = lines.length !== original.length || lines.some((l, i) => l.trim() !== original[i]?.trim());
  const ready = editing && changed && lines.length > 0 && lines.every((l) => l.trim());
  const wanted = JSON.stringify(lines.map((l) => l.trim()));

  useEffect(() => {
    if (!sheet || !ready) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await fetch(`/api/conversations/${conversationId}/avlesning`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ field: sheet.id, lines: JSON.parse(wanted) }),
          signal: abort.signal,
        });
        if (!res.ok) return;
        const body = (await res.json()) as { field: FieldView; marks: MarkView[] };
        setPreview({ key, lines: wanted, field: body.field, marks: body.marks });
      } catch {
        // Stopped by the next edit, or the network: the board keeps the last check.
      } finally {
        if (!abort.signal.aborted) setChecking(false);
      }
    }, CHECK_DELAY_MS);
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
    // `sheet` is named by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversationId, key, wanted, ready]);

  // The last check of this reading stands until the next one comes; the reading as read when nothing is changed.
  const shown = editing && changed && preview?.key === key ? preview : null;
  const board = useMemo(() => withPreview(view, shown), [view, shown]);

  if (!sheet || !onConfirm) return { view, review: null };
  const set = (next: string[], edit = true) => setDraft({ key, lines: next, editing: edit });
  return {
    view: board,
    review: {
      field: sheet.id,
      lines,
      editing,
      checking: checking && ready,
      busy,
      onEdit: () => set([...lines]),
      onCancel: () => {
        setDraft(null);
        setPreview(null);
      },
      onLine: (i, text) => set(lines.map((l, j) => (j === i ? text : l))),
      onAdd: () => set([...lines, ""]),
      onRemove: (i) => set(lines.filter((_, j) => j !== i)),
      onConfirm: () => onConfirm(sheet.id, lines.map((l) => l.trim()), changed),
    },
  };
}
