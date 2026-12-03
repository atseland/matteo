import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestUser, hasDatabase } from "@/test/db";
import { getTutorName, isWelcomed, markWelcomed, setTutorName } from "./settings";

describe.skipIf(!hasDatabase)("user settings (Postgres)", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    alice = await createTestUser();
    bob = await createTestUser();
  });

  afterAll(async () => {
    await alice.cleanup();
    await bob.cleanup();
  });

  it("calls the tutor Matteo until the student chooses, and changes only that student's name", async () => {
    expect(await getTutorName(alice.id)).toBe("Matteo");
    await setTutorName(alice.id, "Mattea");
    expect(await getTutorName(alice.id)).toBe("Mattea");
    expect(await getTutorName(bob.id)).toBe("Matteo");
    await setTutorName(alice.id, "Matteo");
    expect(await getTutorName(alice.id)).toBe("Matteo");
  });

  it("shows «Kom i gang» once per student, also after the tutor's name was chosen", async () => {
    const carol = await createTestUser();
    try {
      expect(await isWelcomed(carol.id)).toBe(false);
      await setTutorName(carol.id, "Mattea");
      expect(await isWelcomed(carol.id)).toBe(false);
      expect(await markWelcomed(carol.id)).toBe(true);
      expect(await markWelcomed(carol.id)).toBe(false);
      expect(await isWelcomed(carol.id)).toBe(true);
      expect(await getTutorName(carol.id)).toBe("Mattea");
      // Carol being welcomed says nothing about Bob.
      expect(await isWelcomed(bob.id)).toBe(false);
      expect(await markWelcomed(bob.id)).toBe(true);
      expect(await isWelcomed(bob.id)).toBe(true);
      expect(await markWelcomed(bob.id)).toBe(false);
    } finally {
      await carol.cleanup();
    }
  });
});
