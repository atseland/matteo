/**
 * Reciprocal Rank Fusion (RRF): merge ranked lists into one.
 *
 *   score(d) = sum over the lists that contain d: weight of the list / (k + rank of d in that list)
 *
 * A list that doesn't contain an item adds nothing for it, so an empty list (a search step that was skipped) leaves
 * the others' order as it was.
 */
export function reciprocalRankFusion(
  lists: string[][],
  k = 60,
  /** How much each list counts, 1 by default. */
  weights: number[] = []
): { id: string; score: number }[] {
  const scores = new Map<string, number>();
  lists.forEach((list, i) => {
    const weight = weights[i] ?? 1;
    list.forEach((id, rank) => scores.set(id, (scores.get(id) ?? 0) + weight / (k + rank + 1)));
  });
  return [...scores].map(([id, score]) => ({ id, score })).sort((a, b) => b.score - a.score);
}
