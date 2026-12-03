import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { query } from "@/lib/db";
import { createConversation } from "@/lib/repo/conversations";
import { createTestUser, hasDatabase } from "@/test/db";

const session = vi.hoisted(() => ({ user: { id: "", email: "", name: "" } }));
vi.mock("@/lib/http", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/http")>()),
  requireUser: async () => ({ user: session.user }),
}));

const sendMail = vi.hoisted(() => vi.fn<(message: { to: string; subject: string; text: string }) => Promise<void>>(async () => {}));
vi.mock("@/lib/mail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail")>()),
  sendMail,
}));

import { POST } from "./route";

/** The Host the request claims must never end up in the mail. */
async function ask(userId: string, conversationId: string) {
  session.user = { id: userId, email: "", name: "" };
  return POST(new Request(`http://evil.example/api/conversations/${conversationId}/phone-link`, { method: "POST" }), {
    params: Promise.resolve({ id: conversationId }),
  });
}

describe.skipIf(!hasDatabase)("POST /api/conversations/[id]/phone-link", () => {
  const users: Awaited<ReturnType<typeof createTestUser>>[] = [];

  async function student({ verified = true, guest = false } = {}) {
    const user = await createTestUser();
    users.push(user);
    await query(`UPDATE "user" SET "emailVerified" = $2, "isAnonymous" = $3 WHERE id = $1`, [user.id, verified, guest]);
    const conversation = await createConversation(user.id);
    return { id: user.id, email: `${user.id}@example.test`, conversationId: conversation.id };
  }

  beforeEach(async () => {
    await query("DELETE FROM rate_limits WHERE key = 'phone-link:all'");
    vi.stubEnv("BETTER_AUTH_URL", "https://matteo.example");
    sendMail.mockClear();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const user of users.splice(0)) {
      await query("DELETE FROM rate_limits WHERE key = $1", [`phone-link:${user.id}`]);
      await user.cleanup();
    }
    await query("DELETE FROM rate_limits WHERE key = 'phone-link:all'");
  });

  it("mails the link to the student's own address", async () => {
    const alice = await student();
    const res = await ask(alice.id, alice.conversationId);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sentTo: alice.email });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const mail = sendMail.mock.calls[0][0];
    expect(mail.to).toBe(alice.email);
    expect(mail.text).toContain(`https://matteo.example/chat/${alice.conversationId}?kamera=1`);
    expect(mail.text).not.toContain("evil.example");
  });

  it("answers 404 for another student's conversation, and mails nothing", async () => {
    const alice = await student();
    const bob = await student();
    expect((await ask(bob.id, alice.conversationId)).status).toBe(404);
    expect((await ask(bob.id, "not-an-id")).status).toBe(404);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("mails nothing to a guest or to an unconfirmed address", async () => {
    const guest = await student({ verified: false, guest: true });
    const unconfirmed = await student({ verified: false });
    expect((await ask(guest.id, guest.conversationId)).status).toBe(403);
    expect((await ask(unconfirmed.id, unconfirmed.conversationId)).status).toBe(403);
    expect(sendMail).not.toHaveBeenCalled();
  });

  it("allows five mails an hour per student", async () => {
    // The middle of a window, so the six requests can't fall on both sides of the hour.
    const hour = 3_600_000;
    vi.spyOn(Date, "now").mockReturnValue(Math.floor(Date.now() / hour) * hour + hour / 2);
    const alice = await student();
    const bob = await student();
    for (let i = 0; i < 5; i++) expect((await ask(alice.id, alice.conversationId)).status).toBe(200);
    const sixth = await ask(alice.id, alice.conversationId);
    expect(sixth.status).toBe(429);
    expect(sixth.headers.get("Retry-After")).toBe("1800");
    expect(sendMail).toHaveBeenCalledTimes(5);
    expect((await ask(bob.id, bob.conversationId)).status).toBe(200);
  });

  it("stops at the day's mails for everyone, without counting a student's refused requests", async () => {
    vi.stubEnv("PHONE_LINK_DAILY_LIMIT", "6");
    // Noon, so the requests can't fall on both sides of an hour or a day.
    vi.spyOn(Date, "now").mockReturnValue(new Date().setUTCHours(12, 30, 0, 0));
    const alice = await student();
    const bob = await student();
    for (let i = 0; i < 7; i++) await ask(alice.id, alice.conversationId);
    expect((await ask(bob.id, bob.conversationId)).status).toBe(200);
    const over = await ask(bob.id, bob.conversationId);
    expect(over.status).toBe(429);
    expect((await over.json()).error).toContain("QR-koden");
    expect(sendMail).toHaveBeenCalledTimes(6);
  });

  it("says so when the mail can't be sent", async () => {
    const alice = await student();
    vi.spyOn(console, "error").mockImplementation(() => {});
    sendMail.mockRejectedValueOnce(new Error("smtp down"));
    expect((await ask(alice.id, alice.conversationId)).status).toBe(503);
  });
});
