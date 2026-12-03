"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DemoResponse } from "@/app/api/demo/route";
import type { DemoLimitInfo } from "@/lib/chat-types";
import { readHeld, type HeldQuestion } from "@/lib/client/held-question";
import { demoStillUsedUp } from "@/lib/demo-limit";

/** The demo's state for this student, or undefined when it couldn't be asked. */
async function askDemo(): Promise<DemoResponse["demo"] | undefined> {
  const res = await fetch("/api/demo", { cache: "no-store" }).catch(() => null);
  return res?.ok ? ((await res.json()) as DemoResponse).demo : undefined;
}

/**
 * Whether today's demo answers are used up in this conversation, and the question that waits meanwhile. A kept
 * question is looked at again when the conversation is opened and when the student comes back to the tab: with answers
 * to be had (a new day, an account of their own), it is given back to the input.
 */
export function useDemoLimit(conversationId: string, giveBack: (held: HeldQuestion) => void) {
  // `stored`: the waiting question is in the browser's storage, not only on this page.
  const [state, setState] = useState<{ limit: DemoLimitInfo; held: HeldQuestion | null; stored: boolean } | null>(null);
  const current = useRef(state);
  const back = useRef(giveBack);
  useEffect(() => {
    current.current = state;
    back.current = giveBack;
  });

  useEffect(() => {
    let gone = false;
    const look = async (opening: boolean) => {
      const held = current.current?.held ?? (opening ? readHeld(conversationId) : null);
      if (!held && !current.current) return;
      const demo = await askDemo();
      if (gone) return;
      // Couldn't ask: a question just read from storage goes to the input, where sending it will tell.
      if (demo === undefined && !opening) return;
      if (demo !== undefined && demoStillUsedUp(demo)) {
        const limit = held?.limit ?? current.current!.limit;
        // The student's own count says more than what was true when the question was kept.
        setState({
          limit: demo && demo.remaining <= 0 ? { ...limit, scope: "student", limit: demo.dailyLimit } : limit,
          held,
          stored: current.current?.held ? current.current.stored : true,
        });
        return;
      }
      current.current = null;
      setState(null);
      if (held) back.current(held);
    };
    void look(true);
    const onReturn = () => document.visibilityState === "visible" && void look(false);
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      gone = true;
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [conversationId]);

  const reached = useCallback((limit: DemoLimitInfo, held: HeldQuestion | null, stored = true) => {
    // A retry turned down keeps the question that already waits.
    setState((now) => (held ? { limit, held, stored } : { limit, held: now?.held ?? null, stored: now?.stored ?? true }));
  }, []);
  const clear = useCallback(() => setState(null), []);

  return useMemo(
    () => ({ limit: state?.limit ?? null, held: state?.held ?? null, stored: state?.stored ?? true, reached, clear }),
    [state, reached, clear]
  );
}
