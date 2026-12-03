import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { hasDatabase } from "@/test/db";

const sendMail = vi.fn<(message: { to: string; subject: string; text: string }) => Promise<void>>(async () => {});
vi.mock("./mail", () => ({ sendMail: (message: { to: string; subject: string; text: string }) => sendMail(message) }));

const KEY = "signup:everyone";
const emails: string[] = [];
let counter = 0;
const newEmail = () => {
  const email = `auth-test-${Date.now()}-${counter++}@example.test`;
  emails.push(email);
  return email;
};

/** A fresh copy of the auth module, so the flags in the environment are read again. */
async function loadAuth() {
  vi.resetModules();
  return import("./auth");
}

describe.skipIf(!hasDatabase)("sign-up (Postgres)", () => {
  beforeEach(async () => {
    sendMail.mockClear();
    vi.stubEnv("BETTER_AUTH_SECRET", process.env.BETTER_AUTH_SECRET || "test-secret-test-secret-test-secret-0123");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    await query("DELETE FROM rate_limits WHERE key = $1", [KEY]);
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await query(`DELETE FROM "user" WHERE email = ANY($1)`, [emails]);
    await query("DELETE FROM rate_limits WHERE key = $1", [KEY]);
  });

  it("refuses new accounts once the day's limit is reached, with a Norwegian message", async () => {
    vi.stubEnv("SIGNUP_DAILY_LIMIT", "2");
    const { auth, SIGNUP_LIMIT_MESSAGE } = await loadAuth();
    const signUp = () => auth.api.signUpEmail({ body: { email: newEmail(), password: "et-langt-passord", name: "Test" } });
    await signUp();
    await signUp();
    const refused = await signUp().catch((error) => error);
    expect(refused).toMatchObject({ statusCode: 429, body: { code: "SIGNUP_LIMIT_REACHED", message: SIGNUP_LIMIT_MESSAGE } });
    expect(SIGNUP_LIMIT_MESSAGE).toMatch(/for mange nye kontoer/);
    const [{ count }] = await query<{ count: string }>(`SELECT count(*) FROM "user" WHERE email = ANY($1)`, [emails]);
    expect(Number(count)).toBe(2);
  });

  it("counts concurrent sign-ups exactly, outside the handler's own transaction", async () => {
    vi.stubEnv("SIGNUP_DAILY_LIMIT", "5");
    const { auth } = await loadAuth();
    const results = await Promise.all(
      Array.from({ length: 24 }, () =>
        auth.api.signUpEmail({ body: { email: newEmail(), password: "et-langt-passord", name: "Test" } }).then(
          () => "ok",
          (error) => (error as { body?: { code?: string } }).body?.code
        )
      )
    );
    expect(results.filter((r) => r === "ok")).toHaveLength(5);
    expect(results.filter((r) => r === "SIGNUP_LIMIT_REACHED")).toHaveLength(19);
  });

  it("rejects a limit that isn't a whole number instead of switching it off", async () => {
    vi.stubEnv("SIGNUP_DAILY_LIMIT", "many");
    const { signupDailyLimit } = await loadAuth();
    expect(() => signupDailyLimit()).toThrow("SIGNUP_DAILY_LIMIT");
  });

  it("logs the student in at once by default, and sends no confirmation mail", async () => {
    const { auth } = await loadAuth();
    const result = await auth.api.signUpEmail({ body: { email: newEmail(), password: "et-langt-passord", name: "Test" } });
    expect(result.token).toBeTruthy();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("with REQUIRE_EMAIL_VERIFICATION=1: sends a Norwegian confirmation link, no session, and no login before it is opened", async () => {
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "1");
    const { auth } = await loadAuth();
    const email = newEmail();
    const result = await auth.api.signUpEmail({ body: { email, password: "et-langt-passord", name: "Test" } });
    expect(result.token).toBeNull();
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
    const message = sendMail.mock.calls[0][0];
    expect(message.to).toBe(email);
    expect(message.subject).toBe("Bekreft e-postadressen din");
    expect(message.text).toMatch(/verify-email\?token=/);

    const login = await auth.api.signInEmail({ body: { email, password: "et-langt-passord" } }).catch((error) => error);
    expect(login).toMatchObject({ statusCode: 403, body: { code: "EMAIL_NOT_VERIFIED" } });

    // Opening the link confirms the address; after that the login works.
    const token = new URL(message.text.match(/https?:\/\/\S+/)![0]).searchParams.get("token")!;
    const verified = await auth.api.verifyEmail({ query: { token }, asResponse: true });
    // The link confirms the address but doesn't log anyone in: whoever opens it may not know the password.
    expect(verified.headers.get("set-cookie") ?? "").not.toMatch(/session_token/);
    expect(message.text).toContain("Har du ikke opprettet konto, kan du se bort fra denne e-posten.");
    const session = await auth.api.signInEmail({ body: { email, password: "et-langt-passord" } });
    expect(session.token).toBeTruthy();
  });
});
