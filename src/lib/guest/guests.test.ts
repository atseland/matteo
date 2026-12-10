/**
 * Guests against Postgres, through Better Auth and the route handlers with a real session cookie. Every guest in the
 * test run is created in this file, so the shared "guest:everyone" counter isn't touched from elsewhere. Accounts are
 * inserted directly, so the sign-up counter (auth.test.ts) isn't either.
 */
import { randomInt, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import sharp from "sharp";
import { afterAll, beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { GET as getAi, PUT as putModel, type AiSettingsResponse } from "@/app/api/ai/route";
import { DELETE as deleteProvider, PUT as putProvider } from "@/app/api/ai/[provider]/route";
import { GET as loginCallback } from "@/app/api/ai/[provider]/callback/route";
import { POST as startLogin } from "@/app/api/ai/[provider]/login/route";
import { POST as finishLogin } from "@/app/api/ai/login/[id]/route";
import { POST as chat } from "@/app/api/chat/route";
import { GET as listRoute } from "@/app/api/conversations/route";
import { DELETE as deleteRoute, PATCH as renameRoute } from "@/app/api/conversations/[id]/route";
import { GET as messagesRoute } from "@/app/api/conversations/[id]/messages/route";
import { GET as imageRoute } from "@/app/api/images/[id]/route";
import { POST as uploadRoute } from "@/app/api/images/route";
import { GUEST_TOTAL_DAILY_LIMIT } from "@/lib/ai/demo";
import { auth } from "@/lib/auth";
import { query, queryOne } from "@/lib/db";
import { getUser } from "@/lib/http";
import { boardHistory, stepsOfMessages } from "@/lib/board/server/history";
import { stepIdAt } from "@/lib/board/server/store";
import { createConversation, DEFAULT_TITLE, insertMessage, listConversations, listMessages } from "@/lib/repo/conversations";
import { deleteExpiredGuests, insertExampleConversations, PHOTO_LEFT_OUT } from "@/lib/repo/guests";
import { getImage, insertImage } from "@/lib/repo/images";
import { getTutorName, setTutorName } from "@/lib/repo/settings";
import { createTestUser, hasDatabase } from "@/test/db";
import { PLACEHOLDER } from "./example-ids";
import { loadExampleConversations } from "./examples";
import { clientAddress, guestAddressKey } from "./lifecycle";
import { GUEST_ERRORS } from "./messages";

const sendMail = vi.fn(async () => {});
vi.mock("@/lib/mail", () => ({ sendMail: () => sendMail() }));

const users: string[] = [];
const addresses = new Set<string>();
const newAddress = () => `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`;

function addressHeaders(forwardedFor: string) {
  const headers = new Headers({ "x-forwarded-for": forwardedFor });
  // As the limit sees it, for removing its counter afterwards.
  addresses.add(clientAddress(headers));
  return headers;
}

/** The cookie header a browser would send back after this response. */
const cookiesOf = (response: Response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function trySignIn(forwardedFor = newAddress()) {
  const response = await auth.api.signInAnonymous({ headers: addressHeaders(forwardedFor), asResponse: true });
  const body = await response.clone().json();
  if (response.ok) users.push(body.user.id);
  return { response, body };
}

async function newGuest(forwardedFor?: string) {
  const { response, body } = await trySignIn(forwardedFor);
  expect(response.status).toBe(200);
  const headers = new Headers({ cookie: cookiesOf(response) });
  return { id: body.user.id as string, headers };
}

const request = (headers: Headers, method = "GET", body?: unknown, url = "http://localhost:3000/api") =>
  new Request(url, {
    method,
    headers: new Headers([...headers, ["content-type", "application/json"]]),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = <T extends Record<string, string>>(value: T) => ({ params: Promise.resolve(value) });

const exists = async (userId: string) => Boolean(await queryOne(`SELECT 1 FROM "user" WHERE id = $1`, [userId]));
const age = (userId: string, days: number) =>
  query(`UPDATE "user" SET "createdAt" = now() - $2 * interval '1 day' WHERE id = $1`, [userId, days]);

describe.skipIf(!hasDatabase)("guests (Postgres)", () => {
  beforeEach(async () => {
    sendMail.mockClear();
    vi.stubEnv("TUTOR_DEMO", "1");
    vi.stubEnv("OPPER_API_KEY", "op-test-not-a-key");
    vi.stubEnv("DEV_CODEX_LOGIN", "");
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "");
    vi.stubEnv("GUEST_DAILY_LIMIT", "100000");
    vi.stubEnv("GUEST_PER_IP_DAILY_LIMIT", "5");
    // Whatever room this machine's disk has: the tests of the reserve set their own.
    vi.stubEnv("IMAGE_MIN_FREE_DISK_MB", "0");
    await query("DELETE FROM rate_limits WHERE key = 'guest:everyone'");
  });
  afterEach(() => vi.unstubAllEnvs());
  afterAll(async () => {
    await query(`DELETE FROM "user" WHERE id = ANY($1)`, [users]);
    await query("DELETE FROM rate_limits WHERE key = ANY($1)", [
      [
        "guest:everyone",
        ...[...addresses, "unknown", "127.0.0.1"].map(guestAddressKey),
        ...users.flatMap((id) => [`demo:${id}`, `chat:${id}`, `image:${id}`]),
      ],
    ]);
  });

  describe("becoming one", () => {
    it("signs in as a guest who starts in a new conversation above the three examples, without calling a model", async () => {
      const fetch = vi.spyOn(globalThis, "fetch");
      const guest = await newGuest();
      expect(fetch).not.toHaveBeenCalled();
      fetch.mockRestore();

      expect(await getUser(guest.headers)).toMatchObject({ id: guest.id, isAnonymous: true });
      const [fresh, ...conversations] = (await listConversations(guest.id)).conversations;
      expect(fresh.title).toBe(DEFAULT_TITLE);
      expect((await listMessages(guest.id, fresh.id)).messages).toHaveLength(0);
      const examples = await loadExampleConversations();
      expect(conversations.map((c) => c.title)).toEqual(examples.map((e) => e.title));
      expect(conversations[0].title).toBe("Eksempel: Grenseverdier");
      // Each conversation is the fixture as the chat would have stored it: boards, graphs with their tables, pointers,
      // the CAS count, the sources and the photo, so the page shows it as it showed the live answers.
      for (const [i, example] of examples.entries()) {
        const { messages } = await listMessages(guest.id, conversations[i].id);
        expect(messages).toHaveLength(example.messages.length);
        for (const [j, stored] of messages.entries()) {
          const fixture = example.messages[j];
          expect(stored).toMatchObject({
            role: fixture.role,
            content: fixture.content,
            ui: fixture.ui ?? [],
            sources: fixture.sources ?? [],
            model: fixture.model ?? null,
            cas_calls: fixture.casCalls ?? 0,
          });
          if (fixture.image) {
            const image = await getImage(guest.id, stored.image_id!);
            expect(image?.mime_type).toBe(fixture.image.mimeType);
            expect(Buffer.from(image!.data).equals(fixture.image.data)).toBe(true);
          } else expect(stored.image_id).toBeNull();
        }
      }
    });

    it("gets the examples' boards v2 with ids of its own, which no one else can read", async () => {
      const examples = await loadExampleConversations();
      const withBoard = examples.findIndex((e) => e.board);
      expect(withBoard).toBeGreaterThanOrEqual(0);
      const example = examples[withBoard];
      const boardOf = async (userId: string) => {
        const [, ...conversations] = (await listConversations(userId)).conversations;
        return conversations[withBoard].id;
      };
      const first = await newGuest();
      const second = await newGuest();
      const [mine, theirs] = [await boardOf(first.id), await boardOf(second.id)];

      const history = await boardHistory(first.id, mine);
      expect(history.version).toBe(example.board!.version);
      expect(history.view.fields.length).toBeGreaterThan(0);
      // Ends on a finished board: no open steps, no «Neste» stop.
      expect(history.steps).toEqual([]);
      expect(history.resume ?? null).toBeNull();
      // Every step is tied to the guest's own copy of its message.
      const { messages } = await listMessages(first.id, mine);
      const summaries = await stepsOfMessages(first.id, mine, messages.map((m) => m.id));
      expect(summaries.map((s) => s.messageId)).toEqual(example.board!.steps.map((s) => messages[s.message].id));

      // New ids per guest, and none of the fixture's placeholders.
      const ids = async (conversationId: string) =>
        (await query<{ id: string; answer_id: string }>("SELECT id, answer_id FROM board_steps WHERE conversation_id = $1", [conversationId]))
          .flatMap((r) => [r.id, r.answer_id]);
      const [firstIds, secondIds] = [await ids(mine), await ids(theirs)];
      expect(firstIds.some((id) => PLACEHOLDER.test(id))).toBe(false);
      expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);
      expect(history.stepId).toBe((await stepIdAt(first.id, mine, history.version)));

      // Another user's board stays theirs.
      const empty = await boardHistory(first.id, theirs);
      expect(empty).toMatchObject({ version: 0, view: { fields: [], marks: [] }, steps: [], stepId: null });
      expect(await stepsOfMessages(first.id, theirs, (await listMessages(second.id, theirs)).messages.map((m) => m.id))).toEqual([]);
      expect((await boardHistory(second.id, theirs)).view.fields.length).toBeGreaterThan(0);
    });

    it.each([
      ["the disk is down to its reserve", "IMAGE_MIN_FREE_DISK_MB", "1000000000"],
      ["the images' shared room is full", "IMAGE_TOTAL_QUOTA_MB", "1"],
      ["the guests' shared room is full", "IMAGE_GUEST_TOTAL_QUOTA_MB", "1"],
    ])("gets the examples without the photo when %s, and is told so", async (_, setting, value) => {
      const filler = await newGuest();
      await insertImage(filler.id, "image/png", Buffer.alloc(1024 * 1024));
      vi.stubEnv(setting, value);
      const guest = await newGuest();

      expect(await query("SELECT 1 FROM images WHERE user_id = $1", [guest.id])).toHaveLength(0);
      const [fresh, ...conversations] = (await listConversations(guest.id)).conversations;
      expect(fresh.title).toBe(DEFAULT_TITLE);
      const examples = await loadExampleConversations();
      expect(conversations.map((c) => c.title)).toEqual(examples.map((e) => e.title));
      const withPhoto = examples.findIndex((e) => e.messages[0].image);
      const { messages } = await listMessages(guest.id, conversations[withPhoto].id);
      expect(messages).toHaveLength(examples[withPhoto].messages.length);
      expect(messages[0]).toMatchObject({ image_id: null, content: `${examples[withPhoto].messages[0].content}\n\n${PHOTO_LEFT_OUT}` });
      expect(messages[1].ui).toEqual(examples[withPhoto].messages[1].ui);
      // Only the message that had the photo says so.
      expect(messages.slice(1).some((m) => m.content.includes(PHOTO_LEFT_OUT))).toBe(false);
      await query("DELETE FROM images WHERE user_id = $1", [filler.id]);
    });

    it("counts guests per client address, and doesn't let a made-up list of addresses start a new count", async () => {
      vi.stubEnv("GUEST_PER_IP_DAILY_LIMIT", "2");
      const address = newAddress();
      await newGuest(address);
      await newGuest(address);
      const refused = await trySignIn(address);
      expect(refused.response.status).toBe(429);
      expect(refused.body.code).toBe(GUEST_ERRORS.addressLimit.code);
      await newGuest(newAddress());

      // Not what Caddy sends: a list can't be trusted, so all such requests share one count.
      await query("DELETE FROM rate_limits WHERE key = ANY($1)", [["unknown", "127.0.0.1"].map(guestAddressKey)]);
      await newGuest(`${newAddress()}, ${address}`);
      await newGuest(`${newAddress()}, ${address}`);
      expect((await trySignIn(`${newAddress()}, ${address}`)).response.status).toBe(429);
    });

    it("counts a whole IPv6 /64 as one address, and keeps no address in the counter's key", async () => {
      vi.stubEnv("GUEST_PER_IP_DAILY_LIMIT", "1");
      const net = `2001:db8:${randomInt(65536).toString(16)}:${randomInt(65536).toString(16)}`;
      await newGuest(`${net}::1`);
      expect((await trySignIn(`${net}:ffff:ffff:ffff:2`)).response.status).toBe(429);
      const keys = await query<{ key: string }>("SELECT key FROM rate_limits WHERE key LIKE 'guest-ip:%'");
      expect(keys.some((k) => k.key.includes("2001"))).toBe(false);
    });

    it("stops at the day's number of guests for everyone together", async () => {
      vi.stubEnv("GUEST_DAILY_LIMIT", "2");
      await newGuest();
      await newGuest();
      const refused = await trySignIn();
      expect(refused.response.status).toBe(429);
      expect(refused.body.code).toBe(GUEST_ERRORS.dailyLimit.code);
    });

    it("isn't possible without a tutor to answer, or when switched off", async () => {
      vi.stubEnv("TUTOR_DEMO", "");
      expect((await trySignIn()).body.code).toBe(GUEST_ERRORS.disabled.code);
      vi.stubEnv("TUTOR_DEMO", "1");
      vi.stubEnv("GUEST_DAILY_LIMIT", "0");
      expect((await trySignIn()).body.code).toBe(GUEST_ERRORS.disabled.code);
    });

    it("reaches the app also when accounts must confirm their address", async () => {
      const guest = await newGuest();
      vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "1");
      expect((await listRoute(request(guest.headers))).status).toBe(200);
    });
  });

  describe("what a guest can't do", () => {
    it("can't reach another user's conversations, messages or images, or another guest's", async () => {
      const student = await createTestUser();
      users.push(student.id);
      const conversation = await createConversation(student.id);
      const image = await insertImage(student.id, "image/png", Buffer.from("secret"));
      if (!image.ok) throw new Error("no image");
      await insertMessage(student.id, { conversationId: conversation.id, role: "user", content: "privat", imageId: image.id });
      const other = await newGuest();
      const [theirs] = (await listConversations(other.id)).conversations;
      const guest = await newGuest();

      for (const id of [conversation.id, theirs.id]) {
        expect((await messagesRoute(request(guest.headers), params({ id }))).status).toBe(404);
        expect((await renameRoute(request(guest.headers, "PATCH", { title: "tatt" }), params({ id }))).status).toBe(404);
        expect((await deleteRoute(request(guest.headers, "DELETE"), params({ id }))).status).toBe(404);
        const message = { role: "user", parts: [{ type: "text", text: "hei" }] };
        expect((await chat(request(guest.headers, "POST", { conversationId: id, message }))).status).toBe(404);
      }
      expect((await imageRoute(request(guest.headers), params({ id: image.id }))).status).toBe(404);
      // Nor attach someone else's photo to a question of their own.
      const [own] = (await listConversations(guest.id)).conversations;
      const stolen = { role: "user", parts: [{ type: "data-image", data: image.id }] };
      expect((await chat(request(guest.headers, "POST", { conversationId: own.id, message: stolen }))).status).toBe(404);

      const listed = await (await listRoute(request(guest.headers))).json();
      const ids = listed.conversations.map((c: { id: string }) => c.id);
      expect(ids).toHaveLength(4);
      expect(ids).not.toContain(conversation.id);
      expect(ids).not.toContain(theirs.id);
      expect((await listMessages(student.id, conversation.id)).messages).toHaveLength(1);
      expect((await listConversations(other.id)).conversations[0].title).toBe(theirs.title);
    });

    it("can't connect an AI account or choose a model, and sees only the demo with the guest's allowance", async () => {
      vi.stubEnv("TUTOR_GUEST_DAILY_LIMIT", "7");
      const guest = await newGuest();
      const attempts = [
        putProvider(request(guest.headers, "PUT", { apiKey: "sk-1234567890abc" }), params({ provider: "openai" })),
        deleteProvider(request(guest.headers, "DELETE"), params({ provider: "openai" })),
        startLogin(request(guest.headers, "POST"), params({ provider: "openai" })),
        startLogin(request(guest.headers, "POST"), params({ provider: "openrouter" })),
        finishLogin(request(guest.headers, "POST", { code: "x" }), params({ id: randomUUID() })),
        putModel(request(guest.headers, "PUT", { providerId: "openai", modelId: "gpt-6.1-terra" })),
      ];
      for (const response of await Promise.all(attempts)) {
        expect(response.status).toBe(403);
        expect((await response.json()).code).toBe(GUEST_ERRORS.notAllowed.code);
      }
      const callback = await loginCallback(
        request(guest.headers, "GET", undefined, "http://localhost:3000/api/ai/openrouter/callback?code=c&state=s"),
        params({ provider: "openrouter" })
      );
      expect(callback.status).toBe(303);
      for (const table of ["ai_credentials", "ai_preferences", "ai_oauth_logins"]) {
        expect(await query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [guest.id])).toHaveLength(0);
      }
      const body: AiSettingsResponse = await (await getAi(request(guest.headers))).json();
      expect(body.selected?.demo).toEqual({ dailyLimit: 7 });
    });

    it("can't change address, password or name, delete itself, or have mail sent", async () => {
      const guest = await newGuest();
      const { email } = (await getUser(guest.headers))!;
      // Through the HTTP handler, as a browser would.
      const attempts: [string, object][] = [
        ["change-email", { newEmail: "a@example.test" }],
        ["change-password", { newPassword: "et-langt-passord", currentPassword: "x" }],
        ["update-user", { name: "Noen andre" }],
        ["delete-user", {}],
        ["delete-anonymous-user", {}],
        ["send-verification-email", { email }],
      ];
      for (const [path, body] of attempts) {
        const headers = new Headers([...guest.headers, ["origin", new URL(process.env.BETTER_AUTH_URL!).origin], ["content-type", "application/json"]]);
        const response = await auth.handler(
          new Request(`${process.env.BETTER_AUTH_URL}/api/auth/${path}`, { method: "POST", headers, body: JSON.stringify(body) })
        );
        expect(response.status, path).toBe(403);
        expect((await response.json()).code).toBe(GUEST_ERRORS.notAllowed.code);
      }
      await auth.api.requestPasswordReset({ body: { email, redirectTo: "/reset-password" } });
      expect(sendMail).not.toHaveBeenCalled();
      expect(await exists(guest.id)).toBe(true);
    });
  });

  describe("limits", () => {
    it("refuses the guest's next answer once the day's allowance is used, and says what to do", async () => {
      vi.stubEnv("TUTOR_GUEST_DAILY_LIMIT", "2");
      const guest = await newGuest();
      const [conversation] = (await listConversations(guest.id)).conversations;
      const dayStart = Math.floor(Date.now() / 86_400_000) * 86_400_000;
      await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, to_timestamp($2 / 1000.0), 2)", [
        `demo:${guest.id}`,
        dayStart,
      ]);
      const before = (await listMessages(guest.id, conversation.id)).messages.length;
      const message = { role: "user", parts: [{ type: "text", text: "Hva er en derivert?" }] };
      const response = await chat(request(guest.headers, "POST", { conversationId: conversation.id, message }));
      expect(response.status).toBe(429);
      expect((await response.json()).error).toBe(
        "Du har brukt dagens svar som gjest. Lag en gratis konto for å fortsette, eller kom tilbake i morgen."
      );
      expect((await listMessages(guest.id, conversation.id)).messages).toHaveLength(before);
    });

    it("tells a guest when the guests' shared demo answers are used up for the day", async () => {
      const guest = await newGuest();
      const [conversation] = (await listConversations(guest.id)).conversations;
      const dayStart = Math.floor(Date.now() / 86_400_000) * 86_400_000;
      await query(
        `INSERT INTO rate_limits (key, window_start, count) VALUES ('demo:guests', to_timestamp($1 / 1000.0), $2)
         ON CONFLICT (key, window_start) DO UPDATE SET count = EXCLUDED.count`,
        [dayStart, GUEST_TOTAL_DAILY_LIMIT]
      );
      const message = { role: "user", parts: [{ type: "text", text: "Hva er en derivert?" }] };
      const response = await chat(request(guest.headers, "POST", { conversationId: conversation.id, message }));
      await query("DELETE FROM rate_limits WHERE key = 'demo:guests'");
      expect(response.status).toBe(429);
      expect((await response.json()).error).toBe(
        "Gjestedemoen er brukt opp for i dag. Lag en gratis konto for å fortsette, eller kom tilbake i morgen."
      );
    });

    it("gives guests less room for images, and all guests together a share of it", async () => {
      vi.stubEnv("IMAGE_GUEST_QUOTA_MB", "1");
      vi.stubEnv("IMAGE_MIN_FREE_DISK_MB", "0");
      const guest = await newGuest();
      const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#fff" } }).png().toBuffer();
      const upload = (headers: Headers) => {
        const form = new FormData();
        form.append("file", new File([new Uint8Array(png)], "a.png", { type: "image/png" }));
        return uploadRoute(new Request("http://localhost:3000/api/images", { method: "POST", headers, body: form }));
      };
      expect((await upload(guest.headers)).status).toBe(200);
      await insertImage(guest.id, "image/png", Buffer.alloc(1024 * 1024));
      expect((await upload(guest.headers)).status).toBe(413);

      const roomy = { userBytes: 1e12, totalBytes: 1e12 };
      expect(await insertImage(guest.id, "image/png", Buffer.from("x"), { ...roomy, guestTotalBytes: 1024 })).toEqual({
        ok: false,
        reason: "total_quota",
      });
      const student = await createTestUser();
      users.push(student.id);
      expect((await insertImage(student.id, "image/png", Buffer.from("x"), roomy)).ok).toBe(true);
    });
  });

  describe("cleanup", () => {
    it("deletes an old guest with everything, and nothing else", async () => {
      const old = await newGuest();
      const recent = await newGuest();
      const student = await createTestUser();
      users.push(student.id);
      await age(student.id, 400);
      await createConversation(student.id);
      await setTutorName(old.id, "Mattea");
      await query("INSERT INTO ai_credentials (user_id, provider_id, credential_type, ciphertext) VALUES ($1, 'openai-codex', 'oauth', 'x')", [old.id]);
      const keys = ["chat", "image", "demo", "oauth-login"].map((name) => `${name}:${old.id}`);
      for (const key of [...keys, `demo:${recent.id}`]) {
        await query("INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)", [key]);
      }
      const conversationIds = (await listConversations(old.id)).conversations.map((c) => c.id);
      await age(old.id, 7.01);
      await age(recent.id, 6.9);

      const only = [old.id, recent.id, student.id];
      expect(await deleteExpiredGuests({ maxAgeDays: 7, limit: 10, onlyUsers: only })).toBe(1);

      expect(await exists(old.id)).toBe(false);
      expect(await query("SELECT 1 FROM messages WHERE conversation_id = ANY($1)", [conversationIds])).toHaveLength(0);
      for (const table of ["conversations", "images", "user_settings", "ai_credentials"]) {
        expect(await query(`SELECT 1 FROM ${table} WHERE user_id = $1`, [old.id])).toHaveLength(0);
      }
      expect(await query(`SELECT 1 FROM session WHERE "userId" = $1`, [old.id])).toHaveLength(0);
      expect(await query("SELECT 1 FROM rate_limits WHERE key = ANY($1)", [keys])).toHaveLength(0);
      expect(await getUser(old.headers)).toBeNull();

      expect((await listConversations(recent.id)).conversations).toHaveLength(4);
      expect(await query("SELECT 1 FROM rate_limits WHERE key = $1", [`demo:${recent.id}`])).toHaveLength(1);
      expect((await listConversations(student.id)).conversations).toHaveLength(1);
    });

    it("removes no more than a batch at a time", async () => {
      const guests = [await newGuest(), await newGuest(), await newGuest()];
      for (const guest of guests) await age(guest.id, 30);
      const onlyUsers = guests.map((g) => g.id);
      expect(await deleteExpiredGuests({ maxAgeDays: 7, limit: 2, onlyUsers })).toBe(2);
      expect(await deleteExpiredGuests({ maxAgeDays: 7, limit: 2, onlyUsers })).toBe(1);
    });

    it("runs when a new guest arrives", async () => {
      const old = await newGuest();
      // Older than any other leftover in the database, so it is in the first batch.
      await age(old.id, 100_000);
      await newGuest();
      expect(await exists(old.id)).toBe(false);
    });
  });

  describe("creating an account", () => {
    /** An account with a password, as sign-up would make it, without counting against the day's sign-ups. */
    async function account() {
      const user = await createTestUser();
      users.push(user.id);
      const { email } = (await queryOne<{ email: string }>(`SELECT email FROM "user" WHERE id = $1`, [user.id]))!;
      await query(
        `INSERT INTO account (id, "accountId", "providerId", "userId", password, "updatedAt")
         VALUES ($1, $2, 'credential', $2, $3, now())`,
        [randomUUID(), user.id, await hashPassword("et-langt-passord")]
      );
      return { id: user.id, email };
    }

    async function guestWhoAskedSomething() {
      const guest = await newGuest();
      await setTutorName(guest.id, "Mattea");
      const own = await createConversation(guest.id);
      await insertMessage(guest.id, { conversationId: own.id, role: "user", content: "mitt spørsmål" });
      return guest;
    }

    it("moves nothing to the account logged in to, and doesn't delete the guest", async () => {
      const guest = await guestWhoAskedSomething();
      const mine = await account();
      const response = await auth.api.signInEmail({
        headers: guest.headers,
        body: { email: mine.email, password: "et-langt-passord" },
        asResponse: true,
      });
      expect(response.status).toBe(200);

      const session = new Headers({ cookie: cookiesOf(response) });
      expect((await getUser(session))?.id).toBe(mine.id);
      expect((await listConversations(mine.id)).conversations).toHaveLength(0);
      expect(await getTutorName(mine.id)).not.toBe("Mattea");
      expect(await exists(guest.id)).toBe(true);
      expect((await listConversations(guest.id)).conversations).toHaveLength(5);
    });

    it("gives no examples to anyone but a new guest", async () => {
      const student = await account();
      const conversation = await createConversation(student.id);
      await insertMessage(student.id, { conversationId: conversation.id, role: "user", content: "privat" });

      const examples = await loadExampleConversations();
      await insertExampleConversations(student.id, examples);
      const guest = await newGuest();
      await insertExampleConversations(guest.id, examples);
      expect((await listConversations(student.id)).conversations).toHaveLength(1);
      expect((await listConversations(guest.id)).conversations).toHaveLength(4);
    });
  });
});
