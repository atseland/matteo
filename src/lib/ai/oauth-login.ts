import { randomUUID } from "node:crypto";
import type { AuthInteraction, AuthPrompt } from "@earendil-works/pi-ai";
import { createUserModels, getInstallationId, type ProviderId } from "./providers";

/**
 * Bridges pi's interactive OAuth login (built for terminals) to the browser.
 *
 * pi drives the flow and calls notify()/prompt(). We record what it asks for
 * in a session object that the settings page polls:
 *  - `auth_url`: the page opens it so the user can sign in with the provider.
 *  - `manual_code`: the page shows a field for pasting the final redirect URL.
 *
 * For "Sign in with ChatGPT", OpenAI redirects to http://127.0.0.1:1455/...,
 * where pi listens. When the app runs on the user's own machine that callback
 * completes the login by itself. When it runs on a server, the redirect fails
 * in the user's browser, and they paste the URL from the address bar instead.
 *
 * pi's callback server binds the fixed port 1455, so only one OAuth login can
 * be pending per server process; a second one is refused up front instead of
 * failing on the port. Sessions live in process memory, which suits a single
 * server instance.
 */

const SESSION_TTL_MS = 3 * 60 * 1000;

/** Thrown when another user's login currently holds the callback port. */
export class LoginBusyError extends Error {}

const isPending = (s: LoginSession) => !["success", "error", "cancelled"].includes(s.status);

export type LoginStatus = "starting" | "waiting" | "completing" | "success" | "error" | "cancelled";

export type LoginView = {
  id: string;
  providerId: ProviderId;
  status: LoginStatus;
  authUrl?: string;
  deviceCode?: { userCode: string; verificationUri: string };
  needsCode: boolean;
  codePlaceholder?: string;
  message?: string;
  error?: string;
};

type LoginSession = LoginView & {
  userId: string;
  createdAt: number;
  abort: AbortController;
  pendingCode?: { resolve: (value: string) => void; reject: (error: Error) => void };
};

const globalForLogins = globalThis as unknown as { aiLoginSessions?: Map<string, LoginSession> };
const sessions = (globalForLogins.aiLoginSessions ??= new Map());

function toView(session: LoginSession): LoginView {
  return {
    id: session.id,
    providerId: session.providerId,
    status: session.status,
    authUrl: session.authUrl,
    deviceCode: session.deviceCode,
    needsCode: session.needsCode,
    codePlaceholder: session.codePlaceholder,
    message: session.message,
    error: session.error,
  };
}

function finish(session: LoginSession, status: LoginStatus, error?: string) {
  session.status = status;
  session.error = error;
  session.needsCode = false;
  session.pendingCode = undefined;
  // Keep finished sessions around briefly so the last poll sees the result.
  setTimeout(() => sessions.delete(session.id), 60_000).unref?.();
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/port 1455 is in use/i.test(message)) {
    return "En annen innlogging pågår akkurat nå. Vent litt og prøv igjen.";
  }
  if (/paste the full callback url|must start with/i.test(message)) {
    return "Det du limte inn er ikke en gyldig adresse. Kopier hele adressen fra adressefeltet.";
  }
  if (/state mismatch/i.test(message)) {
    return "Innloggingen hørte til en tidligere forespørsel. Start på nytt.";
  }
  return `Innloggingen feilet: ${message}`;
}

function createInteraction(session: LoginSession): AuthInteraction {
  return {
    signal: session.abort.signal,
    notify(event) {
      switch (event.type) {
        case "auth_url":
          session.authUrl = event.url;
          session.status = "waiting";
          break;
        case "device_code":
          session.deviceCode = {
            userCode: event.userCode,
            verificationUri: event.verificationUri,
          };
          session.status = "waiting";
          break;
        case "progress":
          session.status = "completing";
          session.message = event.message;
          break;
        case "info":
          session.message = event.message;
          break;
      }
    },
    prompt(prompt: AuthPrompt) {
      if (prompt.type !== "manual_code") {
        return Promise.reject(new Error(`Unsupported login prompt: ${prompt.type}`));
      }
      return new Promise<string>((resolve, reject) => {
        session.needsCode = true;
        session.codePlaceholder = prompt.placeholder;
        session.pendingCode = { resolve, reject };
        // pi aborts the prompt when its local callback server wins the race.
        prompt.signal?.addEventListener(
          "abort",
          () => {
            session.needsCode = false;
            session.pendingCode = undefined;
            reject(new Error("Prompt aborted"));
          },
          { once: true }
        );
      });
    },
  };
}

export async function startOAuthLogin(userId: string, providerId: ProviderId): Promise<LoginView> {
  for (const existing of sessions.values()) {
    if (!isPending(existing)) continue;
    // A user's new attempt replaces their own pending one.
    if (existing.userId === userId) cancelOAuthLogin(userId, existing.id);
    else throw new LoginBusyError();
  }

  const session: LoginSession = {
    id: randomUUID(),
    userId,
    providerId,
    status: "starting",
    needsCode: false,
    createdAt: Date.now(),
    abort: new AbortController(),
  };
  sessions.set(session.id, session);

  const timeout = setTimeout(() => {
    if (session.status !== "success") {
      session.abort.abort();
      finish(session, "error", "Innloggingen tok for lang tid. Prøv igjen.");
    }
  }, SESSION_TTL_MS);
  timeout.unref?.();

  const installationId = await getInstallationId();
  const models = createUserModels(userId);

  // Runs in the background; the client polls getOAuthLogin().
  void models
    .login(providerId, "oauth", createInteraction(session), {
      getDeviceId: () => installationId,
      agentName: "Mattelæreren",
    })
    .then(() => finish(session, "success"))
    .catch((error: unknown) => {
      if (session.status === "cancelled" || session.status === "error") return;
      finish(session, "error", friendlyError(error));
    })
    .finally(() => clearTimeout(timeout));

  // Give pi a moment to produce the authorization URL before answering.
  for (let i = 0; i < 20 && session.status === "starting"; i++) {
    await new Promise((r) => setTimeout(r, 100));
  }
  return toView(session);
}

function getOwnedSession(userId: string, loginId: string): LoginSession | undefined {
  const session = sessions.get(loginId);
  return session && session.userId === userId ? session : undefined;
}

export function getOAuthLogin(userId: string, loginId: string): LoginView | null {
  const session = getOwnedSession(userId, loginId);
  return session ? toView(session) : null;
}

/** Hand the pasted redirect URL (or code) to the waiting login flow. */
export function submitOAuthCode(userId: string, loginId: string, code: string): LoginView | null {
  const session = getOwnedSession(userId, loginId);
  if (!session) return null;
  if (session.pendingCode) {
    session.pendingCode.resolve(code.trim());
    session.pendingCode = undefined;
    session.needsCode = false;
    session.status = "completing";
  }
  return toView(session);
}

export function cancelOAuthLogin(userId: string, loginId: string): boolean {
  const session = getOwnedSession(userId, loginId);
  if (!session) return false;
  session.pendingCode?.reject(new Error("Login cancelled"));
  session.abort.abort();
  finish(session, "cancelled");
  return true;
}
