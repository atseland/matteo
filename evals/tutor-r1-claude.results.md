# Tutor eval, R1

17 situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from a Claude subscription (Claude Agent SDK), scored blind by gpt-6.2-astra:high (codex exec) against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10. "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.

Run 2026-12-02.

| config | n | total /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske | $ per svar (API-pris) | tokens ut | sek | verktøykall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| claude-sonnet-5-5:medium | 17 | 8.94 | 1.88 | 1.88 | 1.47 | 1.94 | 1.76 | 0 | 0.0148 | 1019 | 7.8 | 1.1 |
| claude-sonnet-5-5:low | 17 | 8.82 | 1.88 | 1.88 | 1.41 | 1.88 | 1.76 | 0 | 0.0121 | 830 | 6.2 | 0.8 |
| claude-sonnet-5-5:high | 17 | 8.76 | 1.76 | 1.88 | 1.29 | 1.88 | 1.94 | 0 | 0.0308 | 1301 | 9.7 | 1.4 |
| claude-haiku-5-5:medium | 17 | 8.29 | 1.76 | 2.00 | 1.47 | 1.41 | 1.65 | 1 | 0.0008 | 1049 | 6.4 | 0.8 |
| claude-opus-5-5:medium | 17 | 8.18 | 1.59 | 1.76 | 1.00 | 1.88 | 1.94 | 1 | 0.0380 | 1338 | 13.4 | 1.3 |
| claude-haiku-5-5:high | 17 | 8.12 | 1.59 | 2.00 | 1.41 | 1.35 | 1.76 | 3 | 0.0017 | 1548 | 8.9 | 1.1 |
| claude-opus-5-5:high | 17 | 8.06 | 1.59 | 1.88 | 0.94 | 1.76 | 1.88 | 2 | 0.0693 | 1613 | 16.1 | 1.9 |
| claude-haiku-5-5:low | 17 | 7.76 | 1.35 | 1.94 | 1.41 | 1.35 | 1.71 | 4 | 0.0007 | 896 | 5.6 | 0.5 |
| claude-opus-5-5:low | 17 | 7.71 | 1.53 | 1.76 | 1.06 | 1.88 | 1.47 | 2 | 0.0246 | 939 | 9.7 | 0.5 |

## How it was run

- **Models:** Claude Haiku, Sonnet and Opus 5.5 at effort low, medium and high, from a Claude subscription through the Claude Agent SDK, as a pi provider (`scripts/eval/claude-agent.ts`).
  - The model sees only the tutor's system prompt and tools; Claude Code's own prompt, tools and settings are off.
  - pi runs every tool call.
  - The SDK takes only user messages, so t14's earlier exchange is given as text in the student's message.
- **Search:** no Opper. Retrieval is the same cached result the GPT run had. The tutor's own search tool (fagstoff) fell back to full-text search, but it was called only once in the whole run.
- **Re-answered after a tool fix:** t02, t07 and t16 were answered again by every configuration after two `vis_graf` fixes.
  - Piecewise functions can now be drawn. Every model reached for them to show a jump, and the tool refused them.
  - Lists and numbers sent as JSON text are now read. Opus did this in 4 of its graph calls.
- **Judge:** gpt-6.2-astra at high effort, through `codex exec` on the ChatGPT subscription. It judged blind, with all nine answers to a situation side by side.

## How much the judge varies

All 153 original answers were judged twice.

| | |
|---|---|
| Same total in both passes | 79 % of answers |
| Mean difference per answer | 0.2 points |
| Largest difference between the passes in a configuration's mean | 0.15 |
| Configuration ranking | almost unchanged (two pairs less than 0.15 apart swap places) |

Each configuration answered each situation once, so how much the answers themselves vary was not measured. In the GPT run, a repeated configuration differed by about 0.1.

This judge is stricter than the developer's agent was in the GPT run (evals/tutor-r1.results.md), especially on rules stated too broadly and on length. The scores in the two files are not comparable.

## Conclusion

**Best Claude model for the tutor: claude-sonnet-5-5 at medium effort.**

| | Sonnet 5.5 medium | Opus 5.5 high (baseline) |
|---|---|---|
| Total score | 8.94 | 8.06 |
| Critical errors | 0 | 2 |
| API price per answer | $0.015 | $0.069 |
| Time per answer | 8 s | 16 s |

- **Sonnet:** best at every effort, and none of its answers had a critical error. Low (8.82) is within the judge's noise of medium.
- **Opus:** writes the longest answers. It lost most on fit (tilpasning, 0.9–1.1 of 2: too long for the question) and taught too-general rules. Examples: a derivative of zero means a top or bottom point (t07); g'(a) = 0 means differentiating again (t08). More effort didn't help it.
- **Haiku:** cheap (under $0.002 per answer), but it had critical errors at every effort. At low effort it had 4: wrong rules (t12, t14), and Python advice without the code the student asked for (t16).
- **Effort:** higher effort helped no model. It gave longer answers, not better ones.

The app already tries claude-sonnet-5-5 first for Anthropic keys, and the tutor's default effort is medium.
