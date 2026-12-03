// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardStep } from "@/lib/board/stream";
import { usePlayer } from "./usePlayer";

const task = (id: string, text: string) => ({ op: "felt" as const, field: { kind: "oppgave" as const, id, column: "venstre" as const, text } });
const step = (version: number, n: number, extra: Partial<BoardStep> = {}): BoardStep => ({
  version,
  n,
  si: `Steg ${version}.`,
  colours: [],
  ops: [task(`o${version}`, `Oppgave ${version}`)],
  ...extra,
});
const EMPTY = { version: 0, view: { fields: [], marks: [], legend: [] }, steps: [] };

let reduce = false;
beforeEach(() => {
  vi.useFakeTimers();
  reduce = false;
  window.matchMedia = ((query: string) => ({ matches: query.includes("reduce") ? reduce : false, addEventListener() {}, removeEventListener() {} })) as never;
});
afterEach(() => {
  vi.useRealTimers();
});

const settle = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("the board's player", () => {
  it("shows a step at once, then the next in calm pace, and stops before a new sub-goal until «Neste»", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1, { overskrift: "Finn u′" }));
      result.current.receive(step(2, 2));
      result.current.receive(step(3, 3, { overskrift: "Sett sammen" }));
    });
    await settle(0);
    // An answer's first step starts at once, even with a heading; its sentence waits for nothing.
    expect(result.current.snap.played).toBe(1);
    expect(result.current.snap.heading).toBe("Finn u′");
    expect(result.current.snap.pending.map((s) => s.version)).toEqual([2, 3]);
    await settle(1000);
    expect(result.current.snap.played).toBe(1);
    await settle(1000);
    expect(result.current.snap.played).toBe(2);
    await settle(5000);
    // The new sub-goal waits.
    expect(result.current.snap.paused).toBe(true);
    expect(result.current.snap.played).toBe(2);
    act(() => result.current.next());
    await settle(0);
    expect(result.current.snap.paused).toBe(false);
    expect(result.current.snap.played).toBe(3);
    expect(result.current.snap.heading).toBe("Sett sammen");
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o1", "o2", "o3"]);
  });

  it("shows the rest at once when the student answers", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1));
      result.current.receive(step(2, 2, { overskrift: "Neste delmål", valg: ["Ja", "Nei"] }));
    });
    await settle(3000);
    expect(result.current.snap.paused).toBe(true);
    act(() => result.current.hurry());
    await settle(0);
    expect(result.current.snap.played).toBe(2);
    expect(result.current.snap.valg?.options).toEqual(["Ja", "Nei"]);
    expect(result.current.snap.pending).toEqual([]);
  });

  it("keeps the glow for as long with reduced motion: colour, not motion", async () => {
    reduce = true;
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => result.current.receive(step(1, 1, { ops: [task("o", "Deriver"), { op: "uthev", target: "o", text: "Deriver" }] })));
    await settle(10);
    expect(result.current.snap.highlights).toEqual([{ id: expect.any(String), target: "o", word: "Deriver" }]);
    await settle(2400);
    expect(result.current.snap.highlights).toEqual([]);
  });

  it("ignores steps that don't validate, or that it has shown", async () => {
    const { result } = renderHook(() => usePlayer("c", true, { ...EMPTY, version: 4 }));
    act(() => {
      result.current.receive({ version: 5, n: 1, si: "x", colours: [], ops: [{ op: "eval", code: "alert(1)" }] });
      result.current.receive(step(3, 1));
    });
    await settle(10);
    expect(result.current.snap.played).toBe(4);
    expect(result.current.snap.pending).toEqual([]);
  });
});
