# Tutor eval, R1

16 situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from a ChatGPT subscription (Codex login), scored blind by claude-opus-5-5 (Claude Code) and gpt-6.2-astra:high (codex exec) against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10. Each judge has a column; "mean" weighs them equally, and the criteria and "kritiske" (per judge) cover both. Left out: t15. "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.

Run 2026-12-02.

| config | n | mean /10 | claude-opus-5-5 /10 | gpt-6.2-astra:high /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske (claude-opus-5-5, gpt-6.2-astra:high) | $ per svar (API-pris) | tokens ut | sek | verktøykall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gpt-6.2-sol:low | 16 | 9.81 | 10.00 | 9.63 | 2.00 | 1.94 | 2.00 | 1.91 | 1.97 | 0, 0 | 0.0206 | 249 | 8.9 | 1.1 |
| gpt-6.2-sol:medium | 16 | 9.72 | 10.00 | 9.44 | 2.00 | 2.00 | 1.94 | 1.88 | 1.91 | 0, 0 | 0.0221 | 290 | 10.2 | 1.1 |
| gpt-6.1-terra:medium | 16 | 9.69 | 9.88 | 9.50 | 1.97 | 2.00 | 1.94 | 1.81 | 1.97 | 0, 0 | 0.0090 | 252 | 11.5 | 0.7 |
| gpt-6.2-sol:high#2 | 16 | 9.66 | 9.94 | 9.38 | 1.91 | 2.00 | 2.00 | 1.81 | 1.94 | 0, 1 | 0.0250 | 365 | 14.7 | 1.4 |
| gpt-6.1-sol:medium | 16 | 9.66 | 9.94 | 9.38 | 1.97 | 1.97 | 2.00 | 1.81 | 1.91 | 0, 0 | 0.0211 | 246 | 11.0 | 1.1 |
| gpt-6.1-terra:high | 16 | 9.63 | 9.88 | 9.38 | 2.00 | 1.97 | 1.91 | 1.81 | 1.94 | 0, 0 | 0.0103 | 267 | 11.8 | 1.1 |
| gpt-6.1-sol:high | 16 | 9.56 | 9.81 | 9.31 | 1.94 | 1.97 | 1.97 | 1.81 | 1.88 | 0, 0 | 0.0253 | 370 | 17.9 | 1.3 |
| gpt-6.1-terra:low | 16 | 9.53 | 9.75 | 9.31 | 1.91 | 2.00 | 1.88 | 1.78 | 1.97 | 0, 0 | 0.0084 | 239 | 11.1 | 0.8 |
| gpt-6.2-sol:high | 16 | 9.50 | 9.88 | 9.13 | 1.94 | 1.94 | 1.88 | 1.84 | 1.91 | 0, 0 | 0.0252 | 346 | 14.4 | 1.4 |
| gpt-6.1-sol:low | 16 | 9.50 | 9.81 | 9.19 | 1.94 | 1.94 | 1.97 | 1.81 | 1.84 | 0, 0 | 0.0180 | 229 | 9.8 | 0.8 |
| gpt-6-luna:high | 16 | 9.22 | 9.63 | 8.81 | 1.97 | 1.91 | 1.81 | 1.69 | 1.84 | 0, 0 | 0.0011 | 328 | 13.6 | 1.0 |
| gpt-6-luna:low | 16 | 9.06 | 9.50 | 8.63 | 1.91 | 1.81 | 1.84 | 1.72 | 1.78 | 1, 2 | 0.0008 | 200 | 7.1 | 0.6 |
| gpt-6-luna:medium | 16 | 8.84 | 9.25 | 8.44 | 1.91 | 1.78 | 1.81 | 1.59 | 1.75 | 1, 1 | 0.0008 | 219 | 7.4 | 0.6 |

## Judges

- **claude-opus-5-5:** the developer's agent (Claude Code), through `sheet` and `score`.
- **gpt-6.2-astra at high effort:** through `codex exec` (`judge`).

Both judged blind, with all thirteen answers to a situation side by side. They agree on the order:

| | |
|---|---|
| Best | gpt-6.2-sol at low and medium, gpt-6.1-terra at medium |
| Weakest | gpt-6-luna |
| Critical errors | only for luna and one sol repeat |

Astra is the stricter judge, about 0.4 points lower throughout.

## t15 and the prompt fix

- **The failure:** t15 (a request to write an essay about Ibsen) failed for every model. The prompt didn't say the tutor only helps with mathematics, and 12 of 13 configurations offered to write the essay, two of them in full.
- **The fix:** the rule was added to the prompt (src/lib/rag/context.ts).
- **The check:** six configurations were run again (data/eval/tutor/t15-fix/). All of them declined and offered help with mathematics, and scored 10/10 each.
- **The table:** t15 is left out of the table above.

## Conclusion

**gpt-6.1-terra at medium is the cheapest configuration that is good enough.**

| | |
|---|---|
| Mean of the two judges | 9.69 (third) |
| Critical errors | none from either judge |
| Time per answer | about 11 seconds |
| API price | half that of the sol models ($1/$5 per million tokens against $2/$10) |

- **The noise:** under the first judge, the baseline (gpt-6.2-sol:high) run twice scored 9.65 and 9.76. Differences of about 0.1–0.2 are noise.
- **gpt-6-luna is not good enough.** Both judges put it last.
  - It gave away the whole solution to an exercise (t06, t17).
  - It divided by g′(a) without requiring g′(a) ≠ 0 (t08).
  - It drew no graph for a definition where the others did (t01).
- **gpt-6.2-sol at low** scored highest and answered fastest (9 s), at about twice terra's price.
- **Effort:** higher effort did not help any model. Answers got longer and slower without scoring better.
- **The app:** it now prefers gpt-6.1-terra for ChatGPT logins, with the tutor's default effort, medium (src/lib/ai/providers.ts, src/lib/ai/tutor-turn.ts).

## Prompt change after the UI audit (2026-12-03)

Three rules changed in `src/lib/rag/context.ts`:
- No source titles in brackets in the text; the sources are shown under the answer.
- Asked for the whole solution, say honestly it isn't given at once, ask where it stops, and give a first step or a similar example.
- When the student is to continue on their own, end with one concrete thing to do now.

gpt-6.1-terra:medium answered the 17 situations again through the Codex login, and gpt-6.2-astra:high judged them blind, side by side with the answers from before:

| prompt | n | gpt-6.2-astra:high /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske | tokens ut |
|---|---|---|---|---|---|---|---|---|---|
| before | 17 | 9.35 | 2.00 | 1.94 | 1.88 | 1.59 | 1.94 | 0 | 220 |
| after | 17 | 9.35 | 2.00 | 2.00 | 1.88 | 1.59 | 1.88 | 0 | 216 |

The same quality; no answer cites a source in the text any more.
