/**
 * The board v2 engine core (behind TAVLE_V2=1): pure modules shared by the server extension and the canvas. Nothing
 * here imports Giac; checks take a `Cas` (on the server: `giacCas()` from `@/lib/board/server/giac`, one per request:
 * it keeps at most two calls in Giac's shared queue).
 *
 * - lang: the board language the tutor writes. `parseStep` (zod) per step, `answerProblem` over the answer so far,
 *   `limitProblem` for what an action may add, `parseAddress` for `objekt.linje[del]`, `LIMITS`.
 * - expr: Giac text to a tree and back. `parseExpr`/`parseLine` (Norwegian messages), `toGiac` (for quoting),
 *   `toCas` (the CAS boundary: the only way a tree becomes Giac text; checks every name against the allowlist and
 *   resolves roles and the board's f(x) = … first), `keyOf`, `evaluate` (closed functions, for plotting; no eval).
 * - cas: `Cas` takes only `CasText` (from toCas, or code's own `giac` template); `bounded` caps calls in flight.
 * - terms: `addressLine` gives a line stable paths (`e.2.h.f1`, runs `e.2.h.f1-2`), roles, speech and LaTeX with
 *   \htmlData{t=…,r=…}; `findDel` resolves a quoted term (re-addressing the line with a new run if needed) or lists
 *   the candidates; `plainLatex` strips the wrappers for guards.
 * - roles: `parseRoles` + `completeRoles` (CAS: checks u′, adds the ′-roles left out), `rolesFor`, `slotForMath`
 *   (colour a role in the chat), `ROLE_SLOTS`.
 * - palette: `PALETTES` (light, dark), `ROLE_STYLES` (colour and sign per slot), `boardCssVariables`.
 * - check: `checkStep` (ok / feil / uavklart, with a domain note), `checkAnswer`, `checkHole(curve, x, cas, env)` (with
 *   the graph's parameters and functions as a CasEnv), `definitions`. A CasEnv's `params` are a graph's parameters
 *   at their values (any declared id, such as hh), `defs` its functions.
 * - guard: `texProblem` (shown ≠ computed for the `tex` escape hatch), `casSyntaxProblem`, `revealsAnswer`.
 * - content: the stored and drawn board (`boardViewSchema`, `FieldView`, `LineView`, `MarkView`), `lineView`,
 *   `texLineView`, `roleLegend`. Marks target a term path or a graph object (`objectPath("g", "A")` is `g.A`,
 *   `TARGET_PATH`); KaTeX only ever trusts lowercase term paths.
 * - speech: `speak` reads a tree in Norwegian, or gives null rather than a wrong reading.
 *
 * Render board LaTeX with `renderMath(latex, boardMathOptions())` from `@/lib/math/katex`: it trusts only the board's
 * own \htmlData and draws errors in the text colour, never red.
 */
export { LIMITS, PLACE, ENTRANCES, FIELD_TYPES, GRAPH_TYPES, MARK_TYPES, TIME_TYPES, actionSchema, stepSchema, lineSchema, parseStep, parseAddress, answerProblem, limitProblem, describeIssues } from "./lang";
export type { Action, ActionType, Address, BoardCounts, BoardLine, Step } from "./lang";

export { GAP, VARIABLE, parseExpr, parseLine, toGiac, toCas, keyOf, children, freeNames, evaluate, numberNode } from "./expr";
export type { CasEnv, CasNode, Definitions, ParseResult, ParsedLine } from "./expr";

export { addressLine, findDel, lineId, nodeAt, plainLatex } from "./terms";
export type { AddressedLine, AddressOptions, DelResult, Term } from "./terms";

export { ROLE_SLOTS, MAX_ROLE_FAMILIES, parseRoles, completeRoles, rolesFor, roleSlot, roleNameLatex, slotForMath } from "./roles";
export type { Role, RoleSlot } from "./roles";

export { PALETTES, ROLE_STYLES, boardCssVariables, contrast, difference } from "./palette";
export type { Palette, RoleStyle, Theme } from "./palette";

export { checkStep, checkAnswer, checkHole, definitions } from "./check";
export type { StepCheck, StepOptions, StepStatus } from "./check";

export { texProblem, casSyntaxProblem, revealsAnswer } from "./guard";

export { TARGET_PATH, boardViewSchema, fieldViewSchema, lineViewSchema, markViewSchema, lineView, objectPath, texLineView, roleLegend } from "./content";
export type { BoardView, FieldView, GraphObjectView, LegendEntry, LineExtra, LineView, MarkView, TermView } from "./content";

export { speak } from "./speech";

export { bounded, giac, casList } from "./cas";
export type { Cas, CasAnswer, CasText } from "./cas";
