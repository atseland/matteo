import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestUser, hasDatabase } from "@/test/db";
import { getTutorName, setTutorName } from "./settings";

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
});
