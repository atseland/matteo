import { describe, expect, it, vi } from "vitest";
import { createSerial } from "./serial";

describe("createSerial", () => {
  it("never overlaps, and turns the calls made meanwhile into one more run", async () => {
    const serial = createSerial();
    const log: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const first = serial(async () => {
      log.push("first starts");
      await gate;
      log.push("first ends");
    });
    const second = serial(async () => void log.push("second"));
    const third = serial(async () => void log.push("third"));
    expect(log).toEqual(["first starts"]);
    release();
    await Promise.all([first, second, third]);
    expect(log).toEqual(["first starts", "first ends", "third"]);
  });

  it("goes on after a failed run", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const serial = createSerial();
    await serial(async () => {
      throw new Error("offline");
    });
    const task = vi.fn(async () => {});
    await serial(task);
    expect(task).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });
});
