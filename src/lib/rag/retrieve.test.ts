import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { retrieve, retrieveByIds } from "./retrieve";

// Retrieval against the database, with a small fixture of its own under a separate subject. No Opper key is used, so
// this covers the fallback: names in the question, the graph, and full-text search.
const SUBJECT = "test-fixture";
const id = (s: string) => `test-${s}`;

describe.skipIf(!hasDatabase)("retrieve", () => {
  const key = process.env.OPPER_API_KEY;

  beforeAll(async () => {
    delete process.env.OPPER_API_KEY;
    await cleanup();
    const node = (nid: string, kind: string, label: string, aliases: string[], summary: string) =>
      query(
        `INSERT INTO kg_nodes (id, subject, kind, label, aliases, summary, course, names, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'R1', lower($7), 'must')`,
        [id(nid), SUBJECT, kind, label, aliases, summary, [label, ...aliases].join(" | ")]
      );
    await node("derivative", "concept", "Den deriverte", ["derivert"], "Stigningstallet til tangenten.");
    await node("chain-rule", "rule", "Kjerneregelen", ["kjerneregel"], "Deriver ytre, gang med indre.");
    await node("missing-inner", "misconception", "Glemmer den deriverte av kjernen", [], "Ganger ikke med u'.");
    await node("vector", "concept", "Vektor", [], "Lengde og retning.");
    await query(
      `INSERT INTO kg_edges (source, relation, target) VALUES ($1, 'requires', $2), ($3, 'about', $1)`,
      [id("chain-rule"), id("derivative"), id("missing-inner")]
    );
    const unit = (uid: string, doc: string, title: string, text: string, searchable = true, videos = "[]") =>
      query(
        `INSERT INTO content_units (id, subject, doc_id, doc_title, doc_type, kind, headings, role, focus, context,
                                    searchable, search_text, videos)
         VALUES ($1, $2, $3, $4, 'Fagstoff', 'section', '{}', 'explains', $5, $5, $6, $4 || ' ' || $5, $7::jsonb)`,
        [id(uid), SUBJECT, id(doc), title, text, searchable, videos]
      );
    await unit("rule", "page-a", "Kjerneregelen", "Når en funksjon er sammensatt, deriverer vi den ytre og ganger med den indre.");
    await unit("vectors", "page-b", "Vektorer", "En vektor har lengde og retning, og tegnes som en pil.");
    await unit("film", "page-a", "Kjerneregelen", "[Video: Kjerneregelen]", false, '[{"title": "Kjerneregelen forklart", "url": "https://example.test/v"}]');
    await query(`INSERT INTO unit_nodes (unit_id, node_id, relation) VALUES ($1, $2, 'target')`, [id("rule"), id("chain-rule")]);
  });

  afterAll(async () => {
    await cleanup();
    if (key) process.env.OPPER_API_KEY = key;
  });

  async function cleanup() {
    await query("DELETE FROM content_units WHERE subject = $1", [SUBJECT]);
    await query("DELETE FROM kg_nodes WHERE subject = $1", [SUBJECT]);
  }

  it("finds the concept a question names, with what it builds on and the errors about it", async () => {
    const { concepts } = await retrieve("hvordan bruker jeg kjerneregelen?", { subject: SUBJECT });
    expect(concepts[0]).toMatchObject({
      id: id("chain-rule"),
      prerequisites: [{ id: id("derivative"), label: "Den deriverte" }],
      misconceptions: [{ id: id("missing-inner") }],
    });
  });

  it("leaves out a named concept that another named concept builds on", async () => {
    const { concepts } = await retrieve("den deriverte med kjerneregelen", { subject: SUBJECT });
    expect(concepts.map((c) => c.id)).toEqual([id("chain-rule")]);
  });

  it("finds units through the graph and through text, and offers the page's video", async () => {
    const { units, videos } = await retrieve("hvordan bruker jeg kjerneregelen?", { subject: SUBJECT });
    expect(units[0].id).toBe(id("rule"));
    expect(units.map((u) => u.id)).not.toContain(id("film"));
    expect(videos).toEqual([{ title: "Kjerneregelen forklart", url: "https://example.test/v", page: "Kjerneregelen" }]);
    const byText = await retrieve("hva er en vektor med lengde og retning", { subject: SUBJECT });
    expect(byText.units[0].id).toBe(id("vectors"));
  });

  it("reads units again by id, in that order, with their concepts, leaving out what isn't searchable", async () => {
    const { units, concepts, videos } = await retrieveByIds([id("vectors"), id("film"), id("rule"), id("gone")], { subject: SUBJECT });
    expect(units.map((u) => u.id)).toEqual([id("vectors"), id("rule")]);
    expect(concepts.map((c) => c.id)).toContain(id("chain-rule"));
    expect(videos).toEqual([{ title: "Kjerneregelen forklart", url: "https://example.test/v", page: "Kjerneregelen" }]);
    // Not from another subject.
    expect((await retrieveByIds([id("rule")], { subject: "r1" })).units).toEqual([]);
    expect(await retrieveByIds([], { subject: SUBJECT })).toEqual({ units: [], concepts: [], videos: [] });
  });

  it("searches without calling for an embedding when told not to", async () => {
    const { units } = await retrieve("hvordan bruker jeg kjerneregelen?", { subject: SUBJECT, embed: false });
    expect(units[0].id).toBe(id("rule"));
  });

  it("returns nothing for an empty question", async () => {
    expect(await retrieve("  ", { subject: SUBJECT })).toEqual({ units: [], concepts: [], videos: [] });
  });
});
