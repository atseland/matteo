import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { anonymous } from "better-auth/plugins";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./auth-forms";
import { getPool } from "./db";
import { describeError } from "./chat-log";
import { envInt } from "./env";
import { admitGuest, welcomeGuest } from "./guest/lifecycle";
import { GUEST_ERRORS } from "./guest/messages";
import { sendMail } from "./mail";
import { checkRateLimit } from "./rate-limit";
import { adoptGuestData } from "./repo/guests";

/**
 * Whether a new account must confirm its e-mail address before it can log in (REQUIRE_EMAIL_VERIFICATION=1). Off by
 * default: it needs a working SMTP_URL, and without one nobody could log in. With it on, signing up doesn't log the
 * student in; a link goes to the address, and logging in works once it has been opened.
 */
export function emailVerificationRequired(): boolean {
  return process.env.REQUIRE_EMAIL_VERIFICATION === "1";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** New accounts per day, for everyone together (SIGNUP_DAILY_LIMIT, default 200): sign-up is open and costs money. */
export function signupDailyLimit(): number {
  return envInt("SIGNUP_DAILY_LIMIT", 200);
}

export const SIGNUP_LIMIT_MESSAGE = "Det er for mange nye kontoer i dag. Prøv igjen i morgen.";

/** What a guest may not do with their account: it has no e-mail address or password to look after. */
const NOT_FOR_GUESTS = new Set([
  "/change-email",
  "/change-password",
  "/update-user",
  "/delete-user",
  "/delete-anonymous-user",
  "/send-verification-email",
  "/link-social",
  "/unlink-account",
]);

/** A guest's address is a made-up one on a domain that doesn't exist; nothing is ever mailed to it. */
const isGuestUser = (user: object) => Boolean((user as { isAnonymous?: boolean | null }).isAnonymous);

const verifyEmail = emailVerificationRequired();

export const auth = betterAuth({
  appName: "Matteo",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: getPool(),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    // With verification on, the student isn't logged in until the address is confirmed.
    autoSignIn: !verifyEmail,
    requireEmailVerification: verifyEmail,
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      if (isGuestUser(user)) return;
      await sendMail({
        to: user.email,
        subject: "Tilbakestill passordet ditt",
        text: [
          "Hei!",
          "",
          "Noen (forhåpentligvis du) ba om å tilbakestille passordet ditt på Matteo.",
          `Åpne denne lenken for å velge et nytt passord: ${url}`,
          "",
          "Hvis det ikke var deg, kan du se bort fra denne e-posten.",
        ].join("\n"),
      });
    },
  },
  emailVerification: verifyEmail
    ? {
        sendOnSignUp: true,
        // A student who tries to log in before confirming gets a new link.
        sendOnSignIn: true,
        // Whoever opens the link is not necessarily who chose the password, so the link doesn't log anyone in.
        autoSignInAfterVerification: false,
        async sendVerificationEmail({ user, url }) {
          if (isGuestUser(user)) return;
          await sendMail({
            to: user.email,
            subject: "Bekreft e-postadressen din",
            text: [
              "Hei!",
              "",
              "Takk for at du registrerte deg på Matteo.",
              `Åpne denne lenken for å bekrefte e-postadressen din: ${url}`,
              "",
              "Lenken virker i én time. Har du ikke opprettet konto, kan du se bort fra denne e-posten.",
            ].join("\n"),
          });
        },
      }
    : undefined,
  hooks: {
    // Runs before the sign-up handler opens its database transaction. A check inside a database hook would ask the
    // pool for a second connection while the handler holds one, and many sign-ups at once could exhaust the pool
    // waiting on itself. It counts attempts, so invalid or duplicate ones use the day's allowance too.
    before: createAuthMiddleware(async (ctx) => {
      if (NOT_FOR_GUESTS.has(ctx.path)) {
        const session = await getSessionFromCtx(ctx, { disableRefresh: true });
        if (session && isGuestUser(session.user)) throw APIError.from("FORBIDDEN", GUEST_ERRORS.notAllowed);
      }
      if (ctx.path !== "/sign-up/email") return;
      const allowance = await checkRateLimit("signup:everyone", signupDailyLimit(), DAY_MS);
      if (!allowance.allowed) {
        throw APIError.from("TOO_MANY_REQUESTS", { message: SIGNUP_LIMIT_MESSAGE, code: "SIGNUP_LIMIT_REACHED" });
      }
    }),
    // A new guest gets the example conversations before the response, so they are there when the chat opens.
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/anonymous" || !ctx.context.newSession) return;
      await welcomeGuest(ctx.context.newSession.user.id);
    }),
  },
  plugins: [
    // «Prøv uten konto» (src/lib/guest/).
    anonymous({
      // Runs inside the endpoint, after its cross-site check and before the guest is created, so a forged request
      // from another site uses nobody's allowance.
      async generateName(ctx) {
        await admitGuest(ctx.headers ?? ctx.request?.headers);
        return "Gjest";
      },
      // A guest who creates an account keeps their conversations. The plugin deletes the guest right after this.
      async onLinkAccount({ anonymousUser, newUser }) {
        try {
          await adoptGuestData(anonymousUser.user.id, newUser.user.id);
        } catch (error) {
          console.error(`[guest] keeping the conversations failed: ${describeError(error)}`);
        }
      },
    }),
    // nextCookies must be the last plugin.
    nextCookies(),
  ],
});

export type Session = typeof auth.$Infer.Session;
