import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
let verificationRequired = false;
vi.mock("@/lib/auth", () => ({
  auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } },
  emailVerificationRequired: () => verificationRequired,
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const { getUser, requireUser } = await import("./http");

const unconfirmed = { id: "u1", email: "a@example.test", name: "A", emailVerified: false };
const confirmed = { ...unconfirmed, emailVerified: true };
const headers = new Headers();

describe("sessions with an unconfirmed e-mail address", () => {
  beforeEach(() => {
    getSession.mockReset();
    verificationRequired = false;
  });

  it("changes nothing while confirmation isn't required", async () => {
    getSession.mockResolvedValue({ user: unconfirmed });
    expect(await getUser(headers)).toMatchObject({ id: "u1" });
    expect(await requireUser(headers)).toMatchObject({ user: { id: "u1" } });
  });

  it("stops them in route handlers once it is required: no user, and a 403 with a Norwegian message from requireUser", async () => {
    verificationRequired = true;
    getSession.mockResolvedValue({ user: unconfirmed });
    expect(await getUser(headers)).toBeNull();
    const result = await requireUser(headers);
    expect("response" in result).toBe(true);
    const response = (result as { response: Response }).response;
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: expect.stringMatching(/Bekreft e-postadressen/), code: "EMAIL_NOT_VERIFIED" });
  });

  it("lets confirmed users through, and gives 401 without a session", async () => {
    verificationRequired = true;
    getSession.mockResolvedValue({ user: confirmed });
    expect(await getUser(headers)).toMatchObject({ id: "u1" });
    getSession.mockResolvedValue(null);
    const result = await requireUser(headers);
    expect((result as { response: Response }).response.status).toBe(401);
  });

  it("still lets pages load, so the redirect between login and chat can't loop", async () => {
    verificationRequired = true;
    getSession.mockResolvedValue({ user: unconfirmed });
    expect(await getUser()).toMatchObject({ id: "u1" });
  });
});
