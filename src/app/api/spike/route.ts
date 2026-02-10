import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { embed } from "ai";
import { embeddingModel } from "@/lib/ai/models";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

const FTS_TEST_CASES = [
  { query: "derivert", doc: "Derivasjon av polynomfunksjoner med kjerneregelen", expectMatch: true },
  { query: "grenseverdi", doc: "Grenseverdier og kontinuitet for rasjonale funksjoner", expectMatch: true },
  { query: "polynom", doc: "Andregradslikninger og faktorisering av polynom", expectMatch: true },
  { query: "vektor", doc: "Vektorer i rommet og kryssprodukt", expectMatch: true },
  { query: "integrasjon", doc: "Integrasjon ved substitusjon og delvis integrasjon", expectMatch: true },
  { query: "sannsynlighet", doc: "Sannsynlighetsregning med binomisk fordeling", expectMatch: true },
  { query: "derivert", doc: "Vektorer i rommet og kryssprodukt", expectMatch: false },
];

async function testFTS() {
  // Test Norwegian FTS via a simple RPC function.
  // First, ensure the function exists.
  await supabase.rpc("spike_fts_match", {
    doc_text: "test",
    query_text: "test",
  });

  const results = [];
  for (const tc of FTS_TEST_CASES) {
    const { data, error } = await supabase.rpc("spike_fts_match", {
      doc_text: tc.doc,
      query_text: tc.query,
    });

    if (error) {
      results.push({
        query: tc.query,
        doc: tc.doc.slice(0, 40) + "...",
        matched: null,
        expected: tc.expectMatch,
        pass: false,
        error: error.message,
      });
    } else {
      results.push({
        query: tc.query,
        doc: tc.doc.slice(0, 40) + "...",
        matched: data,
        expected: tc.expectMatch,
        pass: data === tc.expectMatch,
      });
    }
  }

  return results;
}

async function testEmbedding() {
  const start = Date.now();

  const { embedding } = await embed({
    model: embeddingModel,
    value: "Hva er den deriverte av x^3 + 2x?",
  });

  const latencyMs = Date.now() - start;

  return {
    dimensions: embedding.length,
    latencyMs,
    sampleValues: embedding.slice(0, 5),
  };
}

export async function GET() {
  const errors: string[] = [];
  let fts = null;
  let embeddingResult = null;

  try {
    fts = await testFTS();
  } catch (e) {
    errors.push(`FTS: ${e instanceof Error ? e.message : String(e)}`);
    errors.push(
      "FTS test requires the spike_fts_match function. Run this SQL in Supabase SQL Editor:\n" +
        "CREATE OR REPLACE FUNCTION spike_fts_match(doc_text text, query_text text) " +
        "RETURNS boolean LANGUAGE sql STABLE AS $$ " +
        "SELECT to_tsvector('norwegian', doc_text) @@ to_tsquery('norwegian', query_text) $$;"
    );
  }

  try {
    embeddingResult = await testEmbedding();
  } catch (e) {
    errors.push(`Embedding: ${e instanceof Error ? e.message : String(e)}`);
  }

  return NextResponse.json({ fts, embedding: embeddingResult, errors });
}
