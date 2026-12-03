import { describe, expect, it } from "vitest";
import { LineReader, scanStepPrefix, type ReadItem } from "./reader";

function read(chunks: string[], end = true) {
  const items: ReadItem[] = [];
  const reader = new LineReader((i) => items.push(i));
  for (const c of chunks) reader.feed(c);
  if (end) reader.end();
  return { items, reader };
}

describe("the line reader", () => {
  it("hands on each line as it completes, however the stream is cut", () => {
    const { items } = read(["Første set", "ning.\n{\"si\":\"a\",", "\"gjør\":[]}\n", "Siste"]);
    expect(items).toEqual([
      { kind: "text", text: "Første setning.", raw: "Første setning." },
      { kind: "step", value: { si: "a", gjør: [] }, raw: '{"si":"a","gjør":[]}' },
      { kind: "text", text: "Siste", raw: "Siste" },
    ]);
  });

  it("reads a step over several lines, and never says raw JSON written after a label", () => {
    const { items } = read(['{"si":"a",\n', '"gjør":[]}\n', 'Steg 2: {"si":"b"}\n']);
    expect(items.map((i) => i.kind)).toEqual(["step", "step"]);
    expect(items[1]).toMatchObject({ kind: "step", value: { si: "b" } });
  });

  it("skips code fences and blank lines", () => {
    const { items } = read(["```json\n", "\n", '{"si":"a"}\n', "```\n"]);
    expect(items.map((i) => i.kind)).toEqual(["step"]);
  });

  it("reports a step that never closes as broken at the end", () => {
    const { items } = read(['{"si":"a sa "hei"",\n']);
    expect(items).toEqual([expect.objectContaining({ kind: "broken" })]);
  });

  it("drops the half line when the message is cut off", () => {
    const { items, reader } = read(["Hel linje.\nHalv lin"], false);
    reader.discard();
    reader.end();
    expect(items.map((i) => i.kind === "text" && i.text)).toEqual(["Hel linje."]);
  });
});

describe("reading a step while it is written", () => {
  const step = `{"overskrift":"Nærm deg","si":"Et hull, {ikke} \\"JSON\\".","gjør":[{"type":"graf","x":[0,4]},{"type":"funksjon","id":"f","uttrykk":"(x^2-4)/(x-2)"}],"valg":["a","b"]}`;

  it("reads the members before gjør and each action with another after it, at every cut", () => {
    const parsed = JSON.parse(step);
    for (let cut = 1; cut <= step.length; cut++) {
      const prefix = scanStepPrefix(step.slice(0, cut));
      expect(prefix).not.toBeNull();
      // Never more than is whole: the head grows member by member, the last action waits for the whole line.
      for (const [k, v] of Object.entries(prefix!.head)) expect(parsed[k]).toEqual(v);
      expect(prefix!.actions).toEqual(parsed.gjør.slice(0, prefix!.actions.length));
      expect(prefix!.actions.length).toBeLessThanOrEqual(1);
    }
    const graf = step.indexOf("},{") + 2;
    expect(scanStepPrefix(step.slice(0, graf - 1))!.actions).toEqual([]);
    expect(scanStepPrefix(step.slice(0, graf))).toEqual({ head: { overskrift: "Nærm deg", si: 'Et hull, {ikke} "JSON".' }, actions: [{ type: "graf", x: [0, 4] }] });
  });

  it("reads nothing from what isn't a step, and a number only once it has ended", () => {
    expect(scanStepPrefix("Hei")).toBeNull();
    expect(scanStepPrefix('{"si" "a"}')).toBeNull();
    expect(scanStepPrefix('{"n":12')).toEqual({ head: {}, actions: [] });
    expect(scanStepPrefix('{"n":12,')).toEqual({ head: { n: 12 }, actions: [] });
    // gjør before si: the actions are read, and the extension waits for the sentence.
    expect(scanStepPrefix('{"gjør":[{"type":"tøm"},')).toEqual({ head: {}, actions: [{ type: "tøm" }] });
  });

  it("hands on the whole part of a step as it grows, then the step itself", () => {
    const items: ReadItem[] = [];
    const reader = new LineReader((i) => items.push(i));
    for (const c of `Først en setning.\n${step}\nTil slutt.`) reader.feed(c);
    reader.end();
    expect(items.map((i) => i.kind)).toEqual(["text", "partial", "step", "text"]);
    expect(items[1]).toMatchObject({ kind: "partial", head: { si: 'Et hull, {ikke} "JSON".' }, actions: [{ type: "graf" }] });
    expect(items[2]).toMatchObject({ kind: "step", raw: step });
  });

  it("reads no part of a step written over several lines, and starts again on each line", () => {
    const items: ReadItem[] = [];
    const reader = new LineReader((i) => items.push(i));
    for (const c of '{"si":"a",\n"gjør":[{"type":"tøm"},{"type":"tøm"}]}\n{"si":"b","gjør":[{"type":"tøm"},{"type":"tøm"}]}') reader.feed(c);
    reader.end();
    expect(items.map((i) => i.kind)).toEqual(["step", "partial", "step"]);
    expect(items[1]).toMatchObject({ head: { si: "b" } });
  });
});
