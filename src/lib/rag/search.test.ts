import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { replaceChunks, type ChunkInput } from "../../../scripts/db/chunks";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";
import { hybridSearch } from "./search";

// End-to-end retrieval: local embeddings + Norwegian full-text search + RRF in
// SQL. The test loads its own small fixture, so it doesn't depend on content.
const SUBJECT = "test-fixture";

const chunk = (topic: string, content: string): ChunkInput => ({
  subject: SUBJECT,
  chapter: "Test",
  topic,
  content_type: "theory",
  content,
  competency_goals: [],
  exam_metadata: null,
});

const FIXTURE = [
  chunk(
    "Kjerneregelen",
    "Når en funksjon er sammensatt, $f(x) = g(u(x))$, deriverer vi den ytre funksjonen og ganger med den deriverte av den indre: $f'(x) = g'(u) \\cdot u'(x)$."
  ),
  chunk(
    "Eksponentiallikninger",
    "En likning der den ukjente står i eksponenten, som $e^{2x} = 5$, løses ved å ta den naturlige logaritmen på begge sider: $2x = \\ln 5$."
  ),
  chunk(
    "Skalarprodukt",
    "Skalarproduktet av to vektorer er $\\vec{a} \\cdot \\vec{b} = |\\vec{a}||\\vec{b}|\\cos v$. Vektorene står vinkelrett på hverandre når skalarproduktet er null."
  ),
  chunk(
    "Grenseverdier",
    "Grenseverdien $\\lim_{x \\to a} f(x)$ er verdien funksjonen nærmer seg når $x$ går mot $a$, uten at $x$ trenger å være lik $a$."
  ),
  chunk(
    "Fortegnslinjer",
    "En fortegnslinje viser hvor et uttrykk er positivt og negativt. Den brukes til å finne hvor en funksjon vokser og avtar."
  ),
];

describe.skipIf(!hasDatabase)("hybridSearch (Postgres + local embeddings)", () => {
  beforeAll(async () => {
    await replaceChunks(SUBJECT, FIXTURE);
  }, 120_000);

  afterAll(async () => {
    await query("DELETE FROM content_chunks WHERE subject = $1", [SUBJECT]);
  });

  it("finds the chain rule for a question phrased differently", async () => {
    const results = await hybridSearch("hvordan deriverer jeg en sammensatt funksjon?", 3);
    expect(results.map((r) => r.topic)).toContain("Kjerneregelen");
  }, 120_000);

  it("finds exponential equations", async () => {
    const results = await hybridSearch("løs likningen e^(2x) = 5", 3);
    expect(results.map((r) => r.topic)).toContain("Eksponentiallikninger");
  }, 120_000);

  it("ranks by fused score", async () => {
    const results = await hybridSearch("skalarprodukt vektorer", 5);
    const scores = results.map((r) => r.rrf_score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    expect(results[0].topic).toBe("Skalarprodukt");
  }, 120_000);
});
