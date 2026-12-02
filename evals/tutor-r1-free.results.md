# Tutor eval, R1

17 situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from Opper, a ChatGPT subscription (Codex login), a Claude subscription (Claude Agent SDK), scored blind by claude-opus-5-5 (Claude Code) and gpt-6.2-astra:high (codex exec) against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10. Each judge has a column; "mean" weighs them equally, and the criteria and "kritiske" (per judge) cover both. "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.

Run 2026-12-02.

| config | n | mean /10 | claude-opus-5-5 /10 | gpt-6.2-astra:high /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske (claude-opus-5-5, gpt-6.2-astra:high) | $ per svar (API-pris) | tokens ut | sek | verktøykall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| gpt-6.1-terra:medium | 17 | 9.44 | 9.47 | 9.41 | 1.97 | 1.94 | 2.00 | 1.71 | 1.82 | 0, 0 | 0.0078 | 220 | 6.4 | 0.7 |
| claude-sonnet-5-5:medium | 17 | 9.03 | 9.53 | 8.53 | 1.85 | 2.00 | 1.41 | 1.94 | 1.82 | 0, 0 | 0.0279 | 1016 | 7.9 | 0.9 |
| op/alephalpha/kolibri-1.1 | 17 | 6.88 | 7.12 | 6.65 | 1.47 | 1.91 | 0.85 | 1.26 | 1.38 | 0, 4 | 0.0000 | 3102 | 31.2 | 1.8 |

## Which free models were tried

The question was whether a free model is good enough for a demo of the tutor. Every free text model with tool calling at OpenRouter and Opper on 2026-12-02 was asked the 17 situations, one call at a time, with up to 4 retries after a rate limit (20 s, 40 s, 80 s, 160 s). The run was stopped after 1 h 16 min, and only Kolibri was judged, against the two references from the earlier evals.

| model | provider | answered | calls refused (429) | free until |
|---|---|---|---|---|
| alephalpha/kolibri-1.1 | Opper | 17/17 | 0 | 2026-12-07 (launch offer) |
| nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free | OpenRouter | 17/17 | 27 | no end date |
| baidu/ernie-5.5-flash-preview:free | OpenRouter | 17/17 | 41 | 2026-12-07 |
| nvidia/nemotron-3-ultra-550b-a55b:free | OpenRouter | 17/17 | 51 | no end date |
| nvidia/nemotron-3.5-super-vl:free | OpenRouter | 17/17 | 55 | no end date |
| recursive/flint-v1.0:free | OpenRouter | 17/17 | 59 | no end date |
| nvidia/nemotron-3.5-lightning:free | OpenRouter | 17/17 | 68 | no end date |
| gemini/gemma-4-31b | Opper | 14/17 | 71 | no end date |
| gemini/gemma-4-26b-moe | Opper | 12/17 | 60 | no end date |
| google/gemma-4-31b-it:free | OpenRouter | 0/17 | 77 | no end date |
| google/gemma-4-26b-a4b-it:free | OpenRouter | 0/17 | 68 | no end date |

OpenRouter's free models share a per-minute limit and 1000 calls a day, and Gemma's free capacity at Google was exhausted the whole time. A student in a demo would have met an error on most of these models; only Kolibri answered every call.

## Kolibri

- **Not good enough for a student.** 6.9 of 10, against 9.4 for gpt-6.1-terra and 9.0 for claude-sonnet-5-5. Both judges agree (7.1 and 6.7).
- **Broken Norwegian is the main fault** (tilpasning 0.85): German and English words in the text ("wie", "Richtung", "centralt"), made-up words, a `<lang>` placeholder and a JSON block the student would see.
- **It sometimes shows instead of writing:** t08 is two graphs and no text, and in t09 the graph gives the answer away by labelling the inflection point.
- **4 critical answers by Astra:** "lim" said to mean "approaches" (t01), a wrong chain of equalities for the slope (t07), the t09 graph, and "make h ever smaller" for numerical differentiation (t16).
- **Slow and long:** 31 s and 3100 tokens out per answer, against 6–8 s for the references.
- **Free for five more days.** After 2026-12-07 the launch offer ends; Kolibri 1 costs $0.08 / $0.28 per M tokens at Opper.

The Nemotron, ERNIE and Flint answers are kept (gitignored, `data/eval/tutor/free/`) but not judged.

## The demo instead: gpt-6.1-terra through Opper

The demo uses the paid model chosen in evals/tutor-r1.results.md, on the server's Opper key (`src/lib/ai/demo.ts`, Opper's EU route `azure:eu/gpt-6.1-terra`). A student who signs in with ChatGPT gets the same model on their own subscription. The 17 situations were answered through Opper and judged by gpt-6.2-astra:high beside the subscription's answers from the earlier eval:

| route | n | gpt-6.2-astra:high /10 | kritiske | tokens ut | $ per svar |
|---|---|---|---|---|---|
| ChatGPT subscription | 17 | 9.29 | 0 | 220 | 0 (subscription) |
| Opper, `azure:eu/gpt-6.1-terra` | 17 | 9.18 | 0 | 407 | 0.0024 |

The two routes tutor alike; the difference is within what Astra varies between passes (≤0.15). Every situation answered, in 1–21 s, except t07, where one Opper call took 119 s.
