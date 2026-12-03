import { envInt } from "@/lib/env";
import { readBodyWithLimit } from "@/lib/http";

const MAX_BODY_BYTES = 8 * 1024;
const MAX_LINES_PER_MINUTE = envInt("CSP_REPORT_LINES_PER_MINUTE", 30, { min: 1 });

let windowStart = 0;
let linesInWindow = 0;

/** At most MAX_LINES_PER_MINUTE log lines per minute, kept in memory (one app instance). */
function allowLine(now = Date.now()): boolean {
  if (now - windowStart >= 60_000) {
    windowStart = now;
    linesInWindow = 0;
  }
  return ++linesInWindow <= MAX_LINES_PER_MINUTE;
}

/** Origin (or scheme) of a URL or CSP keyword like "inline" or "eval": never a path or query. */
function origin(value: unknown): string {
  if (typeof value !== "string" || !value) return "-";
  try {
    const url = new URL(value);
    return url.origin === "null" ? url.protocol : url.origin;
  } catch {
    return value.replace(/[^\w:'-]/g, "").slice(0, 30) || "-";
  }
}

/** Page routes as templates, so a conversation id never reaches the log; any other path gets a fixed label. */
const ROUTES: [RegExp, string][] = [
  [/^\/$/, "/"],
  [/^\/chat$/, "/chat"],
  [/^\/chat\/[^/]+$/, "/chat/[id]"],
  [/^\/settings$/, "/settings"],
  [/^\/login$/, "/login"],
  [/^\/signup$/, "/signup"],
  [/^\/reset-password$/, "/reset-password"],
  [/^\/reset-password\/new$/, "/reset-password/new"],
];

function path(value: unknown): string {
  if (typeof value !== "string") return "-";
  let pathname: string;
  try {
    pathname = new URL(value).pathname;
  } catch {
    return "-";
  }
  return ROUTES.find(([pattern]) => pattern.test(pathname))?.[1] ?? "other";
}

const directive = (value: unknown) => (typeof value === "string" ? value.replace(/[^\w-]/g, "").slice(0, 40) || "-" : "-");

/** The violations in a `application/csp-report` or `application/reports+json` body, as compact log lines. */
function reportLines(json: unknown): string[] {
  const reports: unknown[] = Array.isArray(json) ? json : [json];
  const lines: string[] = [];
  for (const entry of reports.slice(0, 10)) {
    if (!entry || typeof entry !== "object") continue;
    const e = entry as Record<string, unknown>;
    let r: Record<string, unknown> | undefined;
    if (e["csp-report"] && typeof e["csp-report"] === "object") r = e["csp-report"] as Record<string, unknown>;
    else if (e.type === "csp-violation" && e.body && typeof e.body === "object") r = e.body as Record<string, unknown>;
    if (!r) continue;
    const violated = r["effective-directive"] ?? r["violated-directive"] ?? r.effectiveDirective ?? r.violatedDirective;
    const blocked = r["blocked-uri"] ?? r.blockedURL;
    const document = r["document-uri"] ?? r.documentURL;
    lines.push(`csp-violation directive=${directive(violated)} blocked=${origin(blocked)} document=${path(document)}`);
  }
  return lines;
}

/** Browsers post Content-Security-Policy violations here (no login: the browser sends no cookies reliably). */
export async function POST(request: Request) {
  const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/csp-report" && type !== "application/reports+json") {
    return new Response(null, { status: 204 });
  }
  const body = await readBodyWithLimit(request, MAX_BODY_BYTES);
  if (body === "too_large") return new Response(null, { status: 204 });
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return new Response(null, { status: 204 });
  }
  for (const line of reportLines(json)) {
    if (allowLine()) console.warn(line);
  }
  return new Response(null, { status: 204 });
}
