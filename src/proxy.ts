import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { isAuthPage, safeNextPath } from "@/lib/auth-forms";

/** Pages that lead to the chat anyway, so logging in needn't return to them. */
const START_PAGES = ["/", "/chat"];

/**
 * Optimistic redirects based on the presence of a session cookie. This only
 * steers navigation; pages and API routes verify the session themselves.
 */
export async function proxy(request: NextRequest) {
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
    if (session) {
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
