# Tutor eval, R1

17 situations from evals/tutor-r1.yaml, answered through the real tutor (retrieval, prompt, tools) with models from a Claude subscription (Claude Agent SDK), scored blind by claude-opus-5-5 (Claude Code) and gpt-6.2-astra:high (codex exec) against the teacher's framework, all configurations' answers to one situation side by side. Each criterion is 0–2; the total is out of 10. Each judge has a column; "mean" weighs them equally, and the criteria and "kritiske" (per judge) cover both. "kritiske" counts answers the judge marked as teaching something wrong or giving away a solution. "$ per svar" is the API catalog price of the tokens used; on the subscription it is free. A "#2" configuration is a repeat run, for how much the scores vary.

Run 2026-12-02.

| config | n | mean /10 | claude-opus-5-5 /10 | gpt-6.2-astra:high /10 | korrekthet | lar_eleven_jobbe | tilpasning | forklaring | verktoy | kritiske (claude-opus-5-5, gpt-6.2-astra:high) | $ per svar (API-pris) | tokens ut | sek | verktøykall |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| claude-sonnet-5-5:medium | 17 | 9.32 | 9.71 | 8.94 | 1.94 | 1.94 | 1.65 | 1.97 | 1.82 | 0, 0 | 0.0137 | 930 | 7.1 | 0.9 |
| claude-sonnet-5-5:low | 17 | 9.26 | 9.71 | 8.82 | 1.94 | 1.94 | 1.59 | 1.94 | 1.85 | 0, 0 | 0.0115 | 778 | 5.9 | 0.8 |
| claude-sonnet-5-5:high | 17 | 9.21 | 9.65 | 8.76 | 1.88 | 1.94 | 1.47 | 1.94 | 1.97 | 0, 0 | 0.0293 | 1204 | 9.0 | 1.2 |
| claude-opus-5-5:medium | 17 | 8.68 | 9.18 | 8.18 | 1.79 | 1.88 | 1.15 | 1.91 | 1.94 | 0, 1 | 0.0356 | 1232 | 12.4 | 1.2 |
| claude-haiku-5-5:medium | 17 | 8.68 | 9.06 | 8.29 | 1.85 | 2.00 | 1.65 | 1.44 | 1.74 | 0, 1 | 0.0008 | 989 | 6.2 | 0.8 |
| claude-haiku-5-5:high | 17 | 8.62 | 9.12 | 8.12 | 1.76 | 2.00 | 1.47 | 1.53 | 1.85 | 0, 3 | 0.0016 | 1422 | 8.3 | 0.9 |
| claude-opus-5-5:high | 17 | 8.50 | 8.94 | 8.06 | 1.79 | 1.94 | 1.03 | 1.82 | 1.91 | 0, 2 | 0.0636 | 1415 | 14.3 | 1.7 |
| claude-opus-5-5:low | 17 | 8.50 | 9.29 | 7.71 | 1.76 | 1.88 | 1.32 | 1.94 | 1.59 | 0, 2 | 0.0229 | 868 | 9.1 | 0.4 |
| claude-haiku-5-5:low | 17 | 8.50 | 9.24 | 7.76 | 1.68 | 1.97 | 1.59 | 1.50 | 1.76 | 0, 4 | 0.0006 | 854 | 5.4 | 0.5 |

## How it was run

- **Models:** Claude Haiku, Sonnet and Opus 5.5 at effort low, medium and high, from a Claude subscription through the Claude Agent SDK, as a pi provider (`scripts/eval/claude-agent.ts`).
  - The model sees only the tutor's system prompt and tools; Claude Code's own prompt, tools and settings are off.
  - pi runs every tool call.
  - The SDK takes only user messages, so t14's earlier exchange is given as text in the student's message.
- **Search:** no Opper. Retrieval is the same cached result the GPT run had. The tutor's own search tool (fagstoff) fell back to full-text search, but it was called only once in the whole run.
- **Re-answered after a tool fix:** t02, t07 and t16 were answered again by every configuration after two `vis_graf` fixes.
  - Piecewise functions can now be drawn. Every model reached for them to show a jump, and the tool refused them.
  - Lists and numbers sent as JSON text are now read. Opus did this in 4 of its graph calls.

## Judges

- **gpt-6.2-astra at high effort:** through `codex exec`.
- **claude-opus-5-5:** four Claude Code subagents, each judging four or five situations, given only the blind sheet and the CAS.

Each judge saw all nine answers to a situation side by side, blind.

**How much Astra varies.** All 153 original answers were judged twice by Astra.

| | |
|---|---|
| Same total in both passes | 79 % of answers |
| Mean difference per answer | 0.2 points |
| Largest difference between the passes in a configuration's mean | 0.15 |

**How the two judges differ.** They agree on the order at the top (Sonnet, then the rest) but differ on critical errors.

- Astra marked 13 answers as critical, all from Haiku and Opus, never Sonnet.
- The Claude judges marked none.
- Astra's marks are mostly rules stated too broadly, and they hold up on a check:
  - "f′(x) = 0: grafen er flat (topp- eller bunnpunkt)" (Opus, t07).
  - "Når f′(x) = 0 uten fortegnsskifte, fortsetter funksjonen å vokse" (Haiku, t12).
  - Dividing by g′(a) without requiring g′(a) ≠ 0 (t08).
- The Claude judges were milder on those, and stricter on missing CAS checks.

Each configuration answered each situation once, so how much the answers themselves vary was not measured. In the GPT run, a repeated configuration differed by about 0.1.

## Conclusion

**Best Claude model for the tutor: claude-sonnet-5-5 at medium effort.**

| | Sonnet 5.5 medium | Opus 5.5 high (baseline) |
|---|---|---|
| Score, mean of the judges | 9.32 (first for both) | 8.50 |
| Critical errors | none from either judge | 2 from Astra |
| API price per answer | $0.014 | $0.064 |
| Time per answer | 7 s | 14 s |

- **Sonnet:** best at every effort. Low (9.26) is within the noise of medium.
- **Opus:** writes the longest answers, and both judges took most points from it on fit (tilpasning): too long for the question. It also taught too-general rules. More effort didn't help it.
- **Opus and videos:** in t17 it sometimes wrote its explanation in its thinking, showed a video and closed with one sentence, as if the student had read it. One answer in the eval was only a video, and a probe saw it in about a third of runs. It may be a quirk of Opus inside Claude Code rather than of the model through the API; this run can't tell.
  - Since the run, the tool tells the model when it shows a video or graph before writing anything to the student, and the prompt says the student sees only the answer.
  - In a probe, the note made Opus write the explanation in 3 of 5 such answers.
- **Haiku:** cheap (under $0.002 per answer), but Astra found critical errors at every effort.
- **Effort:** higher effort helped no model. It gave longer answers, not better ones.
- **Claude against GPT:** the Claude models write 3–5 times longer answers than the GPT models (800–1,600 tokens against 200–370). Both judges scored the GPT answers higher, but in separate sheets, so the two files are not a head-to-head comparison.

The app already tries claude-sonnet-5-5 first for Anthropic keys, and the tutor's default effort is medium.
