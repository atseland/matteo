# Retrieval eval, R1

70 questions from evals/retrieval-r1.yaml. nDCG@5 uses the graded relevance; hit@5 is whether a unit graded 2 is in the top 5; recall@10 counts all relevant units; MRR is for the first unit graded 2. The per-kind columns are nDCG@5. "default" is retrieve() as the app calls it.

## 2026-12-02: --all-models --configs vector,vector+graph-0.5

| model | config | nDCG@5 | hit@5 | recall@10 | MRR | concept | method | exercise | misconception | exam |
|---|---|---|---|---|---|---|---|---|---|---|
| deepinfra/Qwen/Qwen3-Embedding-8B | vector | 0.595 | 0.871 | 0.615 | 0.746 | 0.719 | 0.559 | 0.374 | 0.562 | 0.771 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+graph-0.5 | 0.498 | 0.757 | 0.574 | 0.610 | 0.706 | 0.538 | 0.288 | 0.336 | 0.419 |
| deepinfra/Qwen/Qwen3-Embedding-4B | vector | 0.467 | 0.757 | 0.455 | 0.652 | 0.573 | 0.452 | 0.386 | 0.242 | 0.659 |
| deepinfra/Qwen/Qwen3-Embedding-4B | vector+graph-0.5 | 0.414 | 0.729 | 0.499 | 0.544 | 0.589 | 0.407 | 0.351 | 0.211 | 0.368 |
| deepinfra/BAAI/bge-m3 | vector | 0.422 | 0.729 | 0.403 | 0.542 | 0.580 | 0.329 | 0.241 | 0.263 | 0.765 |
| deepinfra/BAAI/bge-m3 | vector+graph-0.5 | 0.389 | 0.700 | 0.468 | 0.509 | 0.551 | 0.346 | 0.203 | 0.253 | 0.566 |
| openai/text-embedding-3-large | vector | 0.510 | 0.757 | 0.516 | 0.620 | 0.756 | 0.490 | 0.245 | 0.304 | 0.631 |
| openai/text-embedding-3-large | vector+graph-0.5 | 0.418 | 0.657 | 0.530 | 0.463 | 0.678 | 0.375 | 0.260 | 0.194 | 0.430 |
| vertexai/gemini-embedding-2 | vector | 0.296 | 0.557 | 0.415 | 0.351 | 0.366 | 0.218 | 0.247 | 0.112 | 0.641 |
| vertexai/gemini-embedding-2 | vector+graph-0.5 | 0.284 | 0.571 | 0.427 | 0.346 | 0.368 | 0.230 | 0.282 | 0.232 | 0.294 |

## 2026-12-02: --configs default,text,vector,vector+text,vector+graph-0.25,vector+graph-1,graph-only,vector+rerank,vector+rerank-bge,vector+graph+rerank

| model | config | nDCG@5 | hit@5 | recall@10 | MRR | concept | method | exercise | misconception | exam |
|---|---|---|---|---|---|---|---|---|---|---|
| deepinfra/Qwen/Qwen3-Embedding-8B | default | 0.603 | 0.857 | 0.616 | 0.734 | 0.726 | 0.589 | 0.409 | 0.529 | 0.730 |
| - | text | 0.165 | 0.329 | 0.240 | 0.212 | 0.243 | 0.240 | 0.088 | 0.063 | 0.025 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector | 0.595 | 0.871 | 0.615 | 0.746 | 0.719 | 0.559 | 0.374 | 0.562 | 0.771 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+text | 0.500 | 0.843 | 0.600 | 0.621 | 0.637 | 0.559 | 0.296 | 0.379 | 0.473 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+graph-0.25 | 0.603 | 0.857 | 0.616 | 0.734 | 0.726 | 0.589 | 0.409 | 0.529 | 0.730 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+graph-1 | 0.597 | 0.857 | 0.608 | 0.729 | 0.726 | 0.589 | 0.409 | 0.529 | 0.681 |
| deepinfra/Qwen/Qwen3-Embedding-8B | graph-only | 0.592 | 0.843 | 0.587 | 0.726 | 0.723 | 0.589 | 0.409 | 0.529 | 0.646 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+rerank | 0.565 | 0.843 | 0.576 | 0.708 | 0.713 | 0.500 | 0.422 | 0.422 | 0.776 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+rerank-bge | 0.527 | 0.814 | 0.530 | 0.661 | 0.708 | 0.423 | 0.448 | 0.304 | 0.765 |
| deepinfra/Qwen/Qwen3-Embedding-8B | vector+graph+rerank | 0.574 | 0.857 | 0.582 | 0.720 | 0.713 | 0.495 | 0.444 | 0.461 | 0.785 |
