import { describe, expect, it } from "vitest";
import { LineReader, type ReadItem } from "./reader";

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
