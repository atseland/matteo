/**
 * Local testing: connect a test user to the developer's ChatGPT login from the Codex CLI (~/.codex/auth.json), so the
 * app's chat answers through it. Run the dev server with DEV_CODEX_LOGIN=1 for the app to use it.
 *
 *   npm run dev:codex -- audit@example.test
 *
 * Only the access token is stored, with no refresh token: OpenAI rotates refresh tokens on use, so letting the app
 * refresh with Codex's would log Codex out. The token lasts about a week; run `codex` once to renew it, then this
 * again. The token is never printed.
 *
 * This is the developer's personal local setup, not a supported way to run the app: it reuses a subscription login
 * outside the app it was issued to. Check the provider's terms before doing the same; a deployed app uses each
 * student's own sign-in or key (src/lib/ai/providers.ts) or the demo tutor (src/lib/ai/demo.ts).
 */
import "../env";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PgCredentialStore } from "@/lib/ai/credential-store";
import { getPool, queryOne } from "@/lib/db";

const email = process.argv[2];
if (!email) throw new Error("Usage: npm run dev:codex -- <email of a test user>");

const user = await queryOne<{ id: string }>(`SELECT id FROM "user" WHERE email = $1`, [email.toLowerCase()]);
if (!user) throw new Error(`No user with the email ${email}; sign up in the app first.`);

const auth = JSON.parse(await readFile(path.join(os.homedir(), ".codex/auth.json"), "utf8"));
const access: string = auth.tokens.access_token;
const claims = JSON.parse(Buffer.from(access.split(".")[1], "base64url").toString());
const expires = claims.exp * 1000;
if (expires < Date.now() + 60 * 60 * 1000) throw new Error("The Codex login expires within the hour; run codex once to renew it.");

await new PgCredentialStore(user.id).modify("openai-codex", async () => ({
  type: "oauth",
  access,
  refresh: "",
  expires: expires - 10 * 60 * 1000,
  accountId: claims["https://api.openai.com/auth"]?.chatgpt_account_id,
}));
console.log(`${email} answers through the Codex login until ${new Date(expires).toLocaleString("nb-NO")}.`);
await getPool().end();
