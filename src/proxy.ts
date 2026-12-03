import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { isAuthPage, safeNextPath } from "@/lib/auth-forms";
import { buildCsp, cspHeaderName } from "@/lib/csp";

/** Pages that lead to the chat anyway, so logging in needn't return to them. */
const START_PAGES = ["/", "/chat"];

/**
 * Optimistic redirects based on the presence of a session cookie. This only
 * steers navigation; pages and API routes verify the session themselves.
 */
export async function proxy(request: NextRequest) {
  // The development pages don't exist in production, for anyone: no redirect to log in first.
  const { pathname } = request.nextUrl;
  if (process.env.NODE_ENV === "production" && (pathname === "/dev" || pathname.startsWith("/dev/"))) {
    return new NextResponse(null, { status: 404 });
  }
  const response = await route(request);
  // A redirect has no page to protect.
  if (response.headers.has("location")) return response;
  return withCsp(request);
}

/**
 * A fresh nonce per page view goes into the CSP, both on the request (Next reads it while rendering, to put it on its
 * scripts) and on the response header. Pages must render dynamically for this (see the root layout).
 */
function withCsp(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const name = cspHeaderName();
  const policy = buildCsp(nonce, { dev: process.env.NODE_ENV === "development", secure: process.env.BETTER_AUTH_URL?.startsWith("https:") });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(name, policy);
  const next = NextResponse.next({ request: { headers: requestHeaders } });
  next.headers.set(name, policy);
  return next;
}

async function route(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = Boolean(getSessionCookie(request));

  if (!hasSession && !isAuthPage(pathname)) {
    // Remember the page (a shared conversation link, settings) so logging in returns to it.
    const login = new URL("/login", request.url);
    const next = START_PAGES.includes(pathname) ? null : safeNextPath(`${pathname}${search}`);
    if (next) login.searchParams.set("next", next);
    return NextResponse.redirect(login);
  }
  if (hasSession && (pathname === "/login" || pathname === "/signup")) {
    // A cookie can outlive its session (expired, or revoked by a password reset). The pages send such a student to
    // /login, so sending them on from here without checking would loop; this check runs only on these two pages.
    const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
    // A guest may open both pages, to create an account or log in.
    if (session && !session.user.isAnonymous) {
      const next = safeNextPath(request.nextUrl.searchParams.get("next")) ?? "/chat";
      return NextResponse.redirect(new URL(next, request.url));
    }
  }
  return NextResponse.next();
}

export const config = {
  // API routes return 401 themselves instead of redirecting.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
