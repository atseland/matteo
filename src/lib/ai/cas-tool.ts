import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import { casEval } from "@/lib/cas/giac";

/**
 * The `cas` tool the tutor model can call: one Giac expression in, the exact result out.
 * It lets the model check its own work and the student's answer instead of computing in its head.
 * What the student sees is decided by the system prompt (the tutor still guides; it doesn't paste
 * CAS output as the answer).
 */
export const CAS_TOOL_NAME = "cas";

/** Per-call deadline; a tutor answer shouldn't wait longer for one computation. */
const TOOL_TIMEOUT_MS = 8_000;

/** Longer results are cut: a huge number or expression costs tokens and tells the model nothing. */
export const MAX_RESULT_CHARS = 2_000;

/**
 * At most this many CAS calls per answer; later calls get an error telling the model to answer. The graphs the tutor
 * draws (vis_graf) spend from the same budget: a graph takes one call per curve, one per point it has to compute and
 * one for its table of values.
 */
export const MAX_CAS_CALLS = 20;

export const CAS_TOOL: Tool = {
  name: CAS_TOOL_NAME,
  description: [
    "Computer algebra system (Giac). Evaluates one expression exactly and returns the result.",
    "Use it to check calculations, solutions and the student's answers before saying whether they are right,",
    "and whenever you compute something (derivatives, limits, equations, simplification, vectors).",
    "Syntax: solve(x^2-5*x+6=0,x), solve(2*e^x-3>0,x), fsolve(cos(x)=x,x), diff(ln(x)^2,x), diff(f,x,2),",
    "limit((x^2-4)/(x-2),x,2), limit(1/x,x,0,1) (1 = from the right, -1 = from the left), limit(f,x,inf),",
    "factor(x^3-x) (polynomials; for integers use ifactor(360) and isprime(n)), normal((x^2-9)/(x-3)),",
    "simplify(...), subst(x^3-6*x,x=2), int(x*e^x,x,0,1),",
    "dot([3,-2],[4,-6]), norm([3,-4]), solve([x+y=3,x-y=1],[x,y]), evalf(sqrt(2),6), exact(0.75).",
    "Write * explicitly (2*x, 2*e^x). Several statements: f(x):=x^2-1;f(3) returns each value.",
    "Each call starts fresh: no variables survive between calls.",
  ].join(" "),
  parameters: {
    type: "object",
    properties: {
      expression: { type: "string", description: "One Giac expression, e.g. solve(x^2-4=0,x)." },
    },
    required: ["expression"],
    additionalProperties: false,
  },
};

/**
 * Notes for Giac outputs that are easy to misread (found in the Giac/SymPy benchmark, scripts/bench/cas).
 * The output itself is never changed; the note is appended so the model interprets it correctly.
 */
export function annotate(expression: string, output: string): string[] {
  const notes: string[] = [];
  const expr = expression.replace(/\s+/g, "");
  if (/(^|[^+-])infinity\b/.test(output)) {
    notes.push(
      "'infinity' is unsigned: the one-sided limits may be +infinity and -infinity. Check them with limit(f,x,a,1) and limit(f,x,a,-1)."
    );
  }
  if (output.includes("bounded_function(")) {
    notes.push("bounded_function means the limit does not exist: the function stays bounded but oscillates.");
  }
  if (/^solve\(/.test(expr) && /^\[\s*x\s*\]$/.test(output.trim())) {
    notes.push("[x] means every real x is a solution.");
  }
  if (output.includes("rootof(")) {
    notes.push("rootof(...) means the roots have no simple closed form. Use fsolve(...) for numeric values.");
  }
  if (/^solve\(/.test(expr) && /\b(sin|cos|tan)\(/.test(expr) && !/,x=[^,)]+\.\./.test(expr)) {
    notes.push(
      "Giac gives only the solutions in one period. Add the period (+k*2*pi for sin and cos, +k*pi for tan) or ask for an interval."
    );
  }
  if (output.trim() === "undef") notes.push("undef means the expression is undefined here.");
  return notes;
}

/** Run one tool call from the model and build the tool result message for it. */
export async function runCasTool(call: ToolCall, callsSoFar: number, signal?: AbortSignal): Promise<ToolResultMessage> {
  const started = performance.now();
  const reply = (text: string, isError: boolean): ToolResultMessage => ({
    role: "toolResult",
    toolCallId: call.id,
    toolName: call.name,
    content: [{ type: "text", text }],
    isError,
    timestamp: Date.now(),
    durationMs: Math.round(performance.now() - started),
  });

  if (call.name !== CAS_TOOL_NAME) return reply(`Unknown tool "${call.name}".`, true);
  if (callsSoFar >= MAX_CAS_CALLS) {
    return reply("CAS call limit for this answer reached. Answer the student now without more calls.", true);
  }
  const expression = call.arguments?.expression;
  if (call.argumentsError || typeof expression !== "string") {
    return reply('Call cas with {"expression": "<Giac expression>"}.', true);
  }

  const result = await casEval(expression, TOOL_TIMEOUT_MS, signal);
  if (result.ok) {
    const output =
      result.output.length > MAX_RESULT_CHARS
        ? `${result.output.slice(0, MAX_RESULT_CHARS)}… [truncated: the result has ${result.output.length} characters. ` +
          "Ask for something smaller, e.g. evalf(...,10), length(...) or a simpler expression.]"
        : result.output;
    const notes = annotate(expression, result.output);
    return reply(notes.length ? `${output}\n\nNote: ${notes.join(" ")}` : output, false);
  }
  const hint =
    result.error === "timeout"
      ? " Try a simpler expression, fsolve for numeric solutions, or reason without the CAS."
      : result.error === "busy"
      ? " Many students are using the CAS right now. Reason without it, or try one simple call again."
      : /Unidirectional limits are distinct/.test(result.message)
        ? " The two-sided limit does not exist because the one-sided limits differ."
        : result.error === "unavailable"
        ? " The CAS is not available; reason carefully without it."
        : "";
  return reply(`${result.error}: ${result.message}${hint}`, true);
}
