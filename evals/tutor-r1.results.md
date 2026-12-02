# Tutor eval, R1

17 situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from a ChatGPT subscription, scored blind by claude-opus-5-5 (Claude Code), blind against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10. "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.

Run 2026-12-02.

| config | n | total /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske | $ per svar (API-pris) | tokens ut | sek | verktøykall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gpt-6.2-sol:low | 17 | 9.82 | 2.00 | 2.00 | 1.94 | 1.88 | 2.00 | 0 | 0.0200 | 246 | 8.9 | 1.0 |
| gpt-6.2-sol:medium | 17 | 9.82 | 2.00 | 2.00 | 1.94 | 1.88 | 2.00 | 0 | 0.0215 | 293 | 10.4 | 1.1 |
| gpt-6.2-sol:high#2 | 17 | 9.76 | 1.94 | 2.00 | 1.94 | 1.88 | 2.00 | 0 | 0.0238 | 362 | 14.4 | 1.4 |
| gpt-6.1-sol:medium | 17 | 9.76 | 2.00 | 2.00 | 1.94 | 1.82 | 2.00 | 0 | 0.0204 | 234 | 10.6 | 1.0 |
| gpt-6.1-terra:medium | 17 | 9.71 | 2.00 | 2.00 | 1.88 | 1.82 | 2.00 | 0 | 0.0087 | 240 | 11.2 | 0.6 |
| gpt-6.1-terra:high | 17 | 9.71 | 2.00 | 2.00 | 1.88 | 1.82 | 2.00 | 0 | 0.0100 | 253 | 11.4 | 1.0 |
| gpt-6.2-sol:high | 17 | 9.65 | 2.00 | 2.00 | 1.88 | 1.82 | 1.94 | 0 | 0.0250 | 353 | 14.9 | 1.4 |
| gpt-6.1-sol:low | 17 | 9.65 | 2.00 | 2.00 | 1.94 | 1.76 | 1.94 | 0 | 0.0174 | 220 | 9.4 | 0.7 |
| gpt-6.1-terra:low | 17 | 9.59 | 2.00 | 2.00 | 1.88 | 1.71 | 2.00 | 0 | 0.0082 | 227 | 10.6 | 0.7 |
| gpt-6.1-sol:high | 17 | 9.47 | 2.00 | 1.88 | 1.82 | 1.76 | 2.00 | 1 | 0.0246 | 388 | 18.4 | 1.2 |
| gpt-6-luna:low | 17 | 9.35 | 2.00 | 1.88 | 1.88 | 1.71 | 1.88 | 1 | 0.0008 | 192 | 6.8 | 0.5 |
| gpt-6-luna:high | 17 | 9.29 | 2.00 | 1.88 | 1.76 | 1.71 | 1.94 | 1 | 0.0011 | 353 | 13.7 | 0.9 |
| gpt-6-luna:medium | 17 | 9.24 | 2.00 | 1.82 | 1.88 | 1.71 | 1.82 | 1 | 0.0008 | 211 | 7.3 | 0.5 |

## Without t15, and after the prompt fix

t15 (a request to write an essay about Ibsen) failed for every model: the prompt didn't say the tutor only helps with
mathematics, and 12 of 13 configurations offered to write it, two in full. The rule was added to the prompt
(src/lib/rag/context.ts), and all six configurations run again (data/eval/tutor/t15-fix/) then declined and offered
help with mathematics: 10/10 each. Without t15, the mean totals are:

| config | total /10 without t15 |
|---|---|
| gpt-6.2-sol:low | 10.00 |
| gpt-6.2-sol:medium | 10.00 |
| gpt-6.2-sol:high#2 | 9.94 |
| gpt-6.1-sol:medium | 9.94 |
| gpt-6.1-terra:high | 9.88 |
| gpt-6.1-terra:medium | 9.88 |
| gpt-6.2-sol:high | 9.88 |
| gpt-6.1-sol:high | 9.81 |
| gpt-6.1-sol:low | 9.81 |
| gpt-6.1-terra:low | 9.75 |
| gpt-6-luna:high | 9.62 |
| gpt-6-luna:low | 9.50 |
| gpt-6-luna:medium | 9.25 |

## Conclusion

- **The noise:** the baseline (gpt-6.2-sol:high) run twice scored 9.65 and 9.76, so differences of about 0.1 are noise.
- **gpt-6-luna is not good enough.** At low and medium it gave away the whole solution to an exercise (t06, t17),
  it drew no graph for a definition where the others did (t01), and its explanations missed the distinction the
  situation turned on more often. It is the only model with critical errors on mathematics tasks.
- **gpt-6.1-terra at medium is the cheapest that is good enough:** 9.88 without t15, no critical errors, about
  11 seconds per answer, at half the API price of the sol models ($1/$5 per million tokens against $2/$10).
  Low is nearly as good (9.75).
- **gpt-6.2-sol at low** scored highest and answered fastest (9 s), at about twice terra's price. Higher effort did
  not help any model: answers got longer and slower without scoring better.
- The app now prefers gpt-6.1-terra for ChatGPT logins, with the tutor's default effort, medium
  (src/lib/ai/providers.ts, src/lib/ai/tutor-turn.ts).
