import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./auth-forms";
import { getPool } from "./db";
import { envInt } from "./env";
import { sendMail } from "./mail";
import { checkRateLimit } from "./rate-limit";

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
        autoSignInAfterVerification: true,
        async sendVerificationEmail({ user, url }) {
          await sendMail({
            to: user.email,
            subject: "Bekreft e-postadressen din",
            text: [
              "Hei!",
              "",
              "Takk for at du registrerte deg på Matteo.",
              `Åpne denne lenken for å bekrefte e-postadressen din: ${url}`,
              "",
              "Lenken virker i én time. Hvis det ikke var deg, kan du se bort fra denne e-posten.",
            ].join("\n"),
          });
        },
      }
    : undefined,
  databaseHooks: {
    user: {
      create: {
        // Runs for every new account, whatever the way in, before anything is stored.
        async before() {
          const allowance = await checkRateLimit("signup:everyone", signupDailyLimit(), DAY_MS);
          if (!allowance.allowed) {
            throw APIError.from("TOO_MANY_REQUESTS", { message: SIGNUP_LIMIT_MESSAGE, code: "SIGNUP_LIMIT_REACHED" });
          }
        },
      },
    },
  },
  // nextCookies must be the last plugin.
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
