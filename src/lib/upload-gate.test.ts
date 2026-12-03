import { describe, expect, it } from "vitest";
import { UploadGate } from "./upload-gate";

describe("UploadGate", () => {
  it("runs up to the limit, queues a few, and rejects the rest at once", async () => {
    const gate = new UploadGate(2, 1);
    const a = await gate.acquire();
    const b = await gate.acquire();
    expect(a && b).toBeTruthy();

    let queuedGotSlot = false;
    const queued = gate.acquire().then((release) => {
      queuedGotSlot = true;
      return release;
    });
    await Promise.resolve();
    expect(queuedGotSlot).toBe(false);

    // Queue is full: rejected immediately.
    expect(await gate.acquire()).toBeNull();

    a!();
    const third = await queued;
    expect(queuedGotSlot).toBe(true);

    b!();
    third!();
    expect(await gate.acquire()).not.toBeNull();
  });

  it("ignores a second release of the same slot", async () => {
    const gate = new UploadGate(1, 0);
    const release = (await gate.acquire())!;
    release();
    release();
    const again = await gate.acquire();
    expect(again).not.toBeNull();
    expect(await gate.acquire()).toBeNull();
  });
});
