import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "./auth-forms";
import { getPool } from "./db";
import { sendMail } from "./mail";

export const auth = betterAuth({
  appName: "Mattelæreren",
  baseURL: process.env.BETTER_AUTH_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: getPool(),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: MIN_PASSWORD_LENGTH,
    maxPasswordLength: MAX_PASSWORD_LENGTH,
    autoSignIn: true,
    revokeSessionsOnPasswordReset: true,
    async sendResetPassword({ user, url }) {
      await sendMail({
        to: user.email,
        subject: "Tilbakestill passordet ditt",
        text: [
          "Hei!",
          "",
          "Noen (forhåpentligvis du) ba om å tilbakestille passordet ditt på Mattelæreren.",
          `Åpne denne lenken for å velge et nytt passord: ${url}`,
          "",
          "Hvis det ikke var deg, kan du se bort fra denne e-posten.",
        ].join("\n"),
      });
    },
  },
  // nextCookies must be the last plugin.
  plugins: [nextCookies()],
});

export type Session = typeof auth.$Infer.Session;
