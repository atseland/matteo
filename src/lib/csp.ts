import { VIDEO_FRAME_SOURCES } from "@/lib/video-hosts";

export const CSP_REPORT_PATH = "/api/csp-report";

/** `enforce` (default) blocks violations; `report-only` only reports them, for rolling the policy out. */
export function cspHeaderName(mode = process.env.CSP_MODE): "Content-Security-Policy" | "Content-Security-Policy-Report-Only" {
  return mode === "report-only" ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
}

/**
 * The policy for one page view. Scripts run only with this request's nonce ('strict-dynamic' lets those load their
 * own chunks). Styles allow 'unsafe-inline' because React and KaTeX set style attributes, which a nonce cannot cover;
 * scripts are what matter. Images come from this app, blob: (photo preview) and data:; videos only from VIDEO_HOSTS.
 */
export function buildCsp(nonce: string, { dev = false, secure = true }: { dev?: boolean; secure?: boolean } = {}): string {
  const directives = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    `frame-src ${VIDEO_FRAME_SOURCES.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(secure ? ["upgrade-insecure-requests"] : []),
    `report-uri ${CSP_REPORT_PATH}`,
  ];
  return directives.join("; ");
}
