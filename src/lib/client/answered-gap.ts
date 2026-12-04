"use client";

import { useCallback, useState } from "react";
import type { OpenGap } from "@/lib/board/gap-reading";

/**
 * The gap the chat input answers (board v2): the one the student picked on the board, or else the last open one; ✕
 * on the chip lets it be. Once the student starts a draft, the draft belongs to the gap it was started for: when that
 * gap closes (answered from another device, or the board moved on), the chip goes and the draft is sent as an ordinary
 * message. It never moves to the next gap on its own, only when the student picks one. With the draft gone, the input
 * follows the board again.
 */
export function useAnsweredGap(gaps: readonly OpenGap[]) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [draft, setDraftText] = useState("");
  // undefined: no draft. null: a draft started without a gap. A key: the gap the draft was started for.
  const [bound, setBound] = useState<string | null | undefined>(undefined);

  const free = gaps.find((g) => g.key === chosen) ?? gaps.at(-1) ?? null;
  const followed = free && free.key !== dismissed ? free : null;
  const inputGap =
    bound === undefined ? followed : bound === null || bound === dismissed ? null : (gaps.find((g) => g.key === bound) ?? null);

  const setDraft = useCallback(
    (text: string) => {
      setDraftText(text);
      setBound((b) => (!text ? undefined : b !== undefined ? b : (followed?.key ?? null)));
    },
    [followed?.key]
  );
  const choose = useCallback((key: string) => {
    setChosen(key);
    setDismissed(null);
    // A draft goes with the gap the student picks.
    setBound((b) => (b === undefined ? b : key));
  }, []);
  const dismiss = useCallback((key: string) => setDismissed(key), []);

  return { inputGap, draft, setDraft, choose, dismiss };
}
