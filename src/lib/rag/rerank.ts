export type RankedItem = {
  id: string;
  vectorRank?: number;
  ftsRank?: number;
};

/**
 * Reciprocal Rank Fusion (RRF) — merges ranked lists into a single score.
 *
 * score(d) = sum over lists: 1 / (k + rank_in_list)
 *
 * Items missing from a list get a penalty rank of `penaltyRank`.
 */
export function reciprocalRankFusion(
  vectorResults: string[],
  ftsResults: string[],
  k: number = 60,
  penaltyRank: number = 1000
): { id: string; score: number }[] {
  const allIds = new Set([...vectorResults, ...ftsResults]);
  const scored: { id: string; score: number }[] = [];

  for (const id of allIds) {
    const vectorRank = vectorResults.indexOf(id);
    const ftsRank = ftsResults.indexOf(id);

    const score =
      1 / (k + (vectorRank >= 0 ? vectorRank + 1 : penaltyRank)) +
      1 / (k + (ftsRank >= 0 ? ftsRank + 1 : penaltyRank));

    scored.push({ id, score });
  }

  return scored.sort((a, b) => b.score - a.score);
}
