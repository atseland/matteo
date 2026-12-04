// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BoardStep } from "@/lib/board/stream";
import { boardIsEmpty, usePlayer } from "./usePlayer";

const task = (id: string, text: string) => ({ op: "felt" as const, field: { kind: "oppgave" as const, id, column: "venstre" as const, text } });
const step = (version: number, n: number, extra: Partial<BoardStep> = {}): BoardStep => ({
  version,
  n,
  si: `Steg ${version}.`,
  colours: [],
  ops: [task(`o${version}`, `Oppgave ${version}`)],
  ...extra,
});
const EMPTY = { version: 0, view: { fields: [], marks: [], legend: [] }, steps: [], stepId: null };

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

  it("shows a later part of a step as soon as it comes, keeping the step's sub-goal and buttons", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1, { overskrift: "Nærm deg", part: 1 }));
    });
    await settle(0);
    expect(result.current.snap.played).toBe(1);
    // The model is still writing: the next action comes while the first part's sentence is being read.
    await settle(300);
    act(() => {
      result.current.receive(step(2, 1, { si: "", part: 2 }));
    });
    await settle(0);
    expect(result.current.snap.played).toBe(2);
    expect(result.current.snap.heading).toBe("Nærm deg");
    expect(result.current.snap.paused).toBe(false);
    // The next step still waits until the first part's sentence has been read.
    act(() => {
      result.current.receive(step(3, 2));
    });
    await settle(400);
    expect(result.current.snap.played).toBe(2);
    await settle(2000);
    expect(result.current.snap.played).toBe(3);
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

  it("drops what waits behind «Neste» when the student answered the task there, and takes the stored board after", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1));
      result.current.receive(step(2, 2, { overskrift: "Deriver kjernen" }));
      result.current.receive(step(3, 3));
    });
    await settle(5000);
    expect(result.current.snap.paused).toBe(true);
    expect(result.current.snap.played).toBe(1);
    act(() => result.current.drop());
    await settle(0);
    // Nothing behind the stop is drawn, and the board doesn't wait any more.
    expect(result.current.snap.paused).toBe(false);
    expect(result.current.snap.pending).toEqual([]);
    expect(result.current.snap.played).toBe(1);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o1"]);
    // The answer's step comes on top of the stored board (4, after 2 and 3): that board is fetched, not guessed.
    const stored = { version: 4, view: { fields: [task("o1", "Oppgave 1, svart").field], marks: [], legend: [] }, steps: [], stepId: null };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(stored))) as never;
    act(() => result.current.receive(step(4, 1)));
    await settle(10);
    expect(result.current.snap.played).toBe(4);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o1"]);
    expect(result.current.snap.view.fields[0]).toMatchObject({ text: "Oppgave 1, svart" });
  });

  it("takes the stored board once what it plays is done, when it was fetched in the middle (another device)", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => result.current.receive(step(1, 1)));
    await settle(10);
    const stored = { version: 3, view: { fields: [task("x", "Fra mobilen").field], marks: [], legend: [] }, steps: [], stepId: null };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(stored))) as never;
    await act(async () => {
      await result.current.refresh();
    });
    // Not under the step being shown…
    expect(result.current.snap.played).toBe(1);
    await settle(3000);
    // …but once it is done.
    expect(result.current.snap.played).toBe(3);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["x"]);
  });

  it("fetches the board when a step comes that doesn't follow the one shown, instead of drawing on the wrong board", async () => {
    const stored = { version: 6, view: { fields: [task("o6", "Seks").field], marks: [], legend: [] }, steps: [], stepId: null };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(stored))) as never;
    const { result } = renderHook(() => usePlayer("c", true, { ...EMPTY, version: 2 }));
    act(() => result.current.receive(step(6, 1)));
    await settle(10);
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(result.current.snap.played).toBe(6);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o6"]);
  });

  it("redraws from the stored board when a step comes at a version it has shown, made by another step (a dropped answer)", async () => {
    const A = "00000000-0000-4000-8000-00000000000a";
    const B = "00000000-0000-4000-8000-00000000000b";
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => result.current.receive(step(1, 1, { id: A })));
    await settle(3000);
    expect(result.current.snap.stepId).toBe(A);
    // The answer that drew step 1 was dropped; a new answer's first step has the same version, and another id.
    const stored = { version: 1, view: { fields: [task("ny", "Ny").field], marks: [], legend: [] }, steps: [], stepId: B };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(stored))) as never;
    act(() => result.current.receive(step(1, 1, { id: B, ops: [task("ny", "Ny")] })));
    await settle(10);
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(result.current.snap.stepId).toBe(B);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["ny"]);
    // The step after it follows on the right board.
    act(() => result.current.receive(step(2, 2)));
    await settle(3000);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["ny", "o2"]);
  });

  it("takes a fetched board at the version it shows when another step made it", async () => {
    const A = "00000000-0000-4000-8000-00000000000a";
    const B = "00000000-0000-4000-8000-00000000000b";
    const { result } = renderHook(() =>
      usePlayer("c", true, { version: 2, view: { fields: [task("gammel", "Gammel").field], marks: [], legend: [] }, steps: [], stepId: A })
    );
    const stored = { version: 2, view: { fields: [task("ny", "Ny").field], marks: [], legend: [] }, steps: [], stepId: B };
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify(stored))) as never;
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.snap.stepId).toBe(B);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["ny"]);
  });

  it("keeps the board in view while it waits for «Neste», even when nothing is drawn on it", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1));
      result.current.receive(step(2, 2, { ops: [{ op: "fjern", id: "o1" }] }));
      result.current.receive(step(3, 3, { overskrift: "Neste delmål" }));
    });
    await settle(8000);
    expect(result.current.snap.paused).toBe(true);
    expect(result.current.snap.view.fields).toEqual([]);
    expect(boardIsEmpty(result.current.snap)).toBe(false);
    act(() => result.current.next());
    await settle(0);
    expect(boardIsEmpty(result.current.snap)).toBe(false);
    expect(boardIsEmpty({ ...result.current.snap, view: { fields: [], marks: [], legend: [] }, paused: false, valg: null, heading: null })).toBe(true);
  });

  it("keeps the board in view after «Neste» when the new sub-goal's first part clears it, until the next part draws", async () => {
    // The step after the stop is shown action by action: «tøm» first, the content in a later part.
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1));
      result.current.receive(step(2, 2, { overskrift: "Nytt delmål", part: 1, ops: [{ op: "tøm" }] }));
    });
    await settle(8000);
    expect(result.current.snap.paused).toBe(true);
    act(() => result.current.next());
    await settle(0);
    expect(result.current.snap.played).toBe(2);
    expect(result.current.snap.view.fields).toEqual([]);
    // The sub-goal stands (where «Neste» hands the focus), so the board's part of the page is not hidden under it.
    expect(result.current.snap.heading).toBe("Nytt delmål");
    expect(boardIsEmpty(result.current.snap)).toBe(false);
    act(() => result.current.receive(step(3, 2, { si: "", part: 2 })));
    await settle(10);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o3"]);
    expect(result.current.snap.heading).toBe("Nytt delmål");
  });

  it("restores the first sub-goal's heading on a reload that ends in a later part of it", async () => {
    // The answer's first step, shown in three parts: only the first has the heading.
    const summary = (version: number, part: number, extra: object = {}) => ({ version, n: 1, part, si: part === 1 ? "Her." : "", colours: [], messageId: null, ...extra });
    const history = {
      version: 3,
      view: { fields: [task("o1", "1").field], marks: [], legend: [] },
      steps: [summary(1, 1, { overskrift: "Finn u og v" }), summary(2, 2), summary(3, 3)],
      stepId: null,
    };
    const { result } = renderHook(() => usePlayer("c", true, history));
    await settle(10);
    expect(result.current.snap.heading).toBe("Finn u og v");
  });

  it("never takes focus from the student's input for a new gap, and says it instead", async () => {
    const composer = document.createElement("textarea");
    document.body.append(composer);
    composer.focus();
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => result.current.receive(step(1, 1, { ops: [task("o", "Deriver"), { op: "fokus", gap: "l" }] })));
    await settle(10);
    expect(document.activeElement).toBe(composer);
    expect(result.current.snap.announce).toMatch(/luke/i);
    composer.remove();
  });

  it("says that the board waits for «Neste»", async () => {
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    act(() => {
      result.current.receive(step(1, 1));
      result.current.receive(step(2, 2, { overskrift: "Sett sammen" }));
    });
    await settle(3000);
    expect(result.current.snap.paused).toBe(true);
    expect(result.current.snap.announce).toMatch(/Neste.*Sett sammen/);
  });

  it("keeps the newest board when two fetches come back out of order", async () => {
    const board = (version: number) => ({ version, view: { fields: [task(`o${version}`, "x").field], marks: [], legend: [] }, steps: [], stepId: null });
    const delays = [300, 10];
    let call = 0;
    globalThis.fetch = vi.fn(async () => {
      const i = call++;
      await new Promise((r) => setTimeout(r, delays[i]));
      return new Response(JSON.stringify(board(i === 0 ? 2 : 3)));
    }) as never;
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    await act(async () => {
      const first = result.current.refresh();
      const second = result.current.refresh();
      await vi.advanceTimersByTimeAsync(400);
      await Promise.all([first, second]);
    });
    expect(result.current.snap.played).toBe(3);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o3"]);
  });

  it("never takes focus from an input on the board either (the student typing in another gap)", async () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes("fine"), addEventListener() {}, removeEventListener() {} })) as never;
    const stage = document.createElement("div");
    stage.innerHTML = '<input id="typing"><div data-gap="l"><input id="new"></div>';
    document.body.append(stage);
    const typing = stage.querySelector<HTMLInputElement>("#typing")!;
    typing.focus();
    const { result } = renderHook(() => usePlayer("c", true, EMPTY));
    (result.current.stage as { current: HTMLDivElement | null }).current = stage;
    act(() => result.current.receive(step(1, 1, { ops: [task("o", "Deriver"), { op: "fokus", gap: "l" }] })));
    await settle(10);
    expect(document.activeElement).toBe(typing);
    expect(result.current.snap.announce).toMatch(/luke/i);
    stage.remove();
  });

  it("stops again after a reload where the last answer waits for «Neste», unless this browser went past it", async () => {
    const whole = { version: 3, view: { fields: [task("o1", "1").field, task("o2", "2").field, task("o3", "3").field], marks: [], legend: [] }, steps: [], stepId: null };
    const stopAt = step(3, 3, { overskrift: "Sett sammen", id: "33333333-3333-4333-8333-333333333333" });
    const resume = {
      from: 2,
      view: { fields: [task("o1", "1").field, task("o2", "2").field], marks: [], legend: [] },
      stepId: "22222222-2222-4222-8222-222222222222",
      steps: [stopAt],
    };
    window.localStorage.clear();
    const { result, unmount } = renderHook(() => usePlayer("c", true, { ...whole, resume }));
    await settle(10);
    expect(result.current.snap.played).toBe(2);
    expect(result.current.snap.paused).toBe(true);
    expect(result.current.snap.view.fields.map((f) => f.id)).toEqual(["o1", "o2"]);
    act(() => result.current.next());
    await settle(10);
    expect(result.current.snap.played).toBe(3);
    expect(result.current.snap.stepId).toBe(stopAt.id);
    unmount();
    // Past it once: the next reload shows the board whole.
    const again = renderHook(() => usePlayer("c", true, { ...whole, resume }));
    await settle(10);
    expect(again.result.current.snap.played).toBe(3);
    expect(again.result.current.snap.paused).toBe(false);
  });
});
