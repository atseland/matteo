import { afterEach, describe, expect, it } from "vitest";
import { envInt } from "./env";

const NAME = "MATTEO_TEST_ENV_INT";

describe("envInt", () => {
  afterEach(() => {
    delete process.env[NAME];
  });

  it("uses the default when unset or empty", () => {
    expect(envInt(NAME, 7)).toBe(7);
    process.env[NAME] = " ";
    expect(envInt(NAME, 7)).toBe(7);
  });

  it("reads whole numbers", () => {
    process.env[NAME] = "40";
    expect(envInt(NAME, 7)).toBe(40);
    process.env[NAME] = "0";
    expect(envInt(NAME, 7)).toBe(0);
  });

  it("rejects values that would turn into NaN or break the limit", () => {
    for (const bad of ["4o", "1.5", "abc", "1e3", "Infinity"]) {
      process.env[NAME] = bad;
      expect(() => envInt(NAME, 7)).toThrow(NAME);
    }
    process.env[NAME] = "-1";
    expect(() => envInt(NAME, 7)).toThrow(NAME);
    process.env[NAME] = "0";
    expect(() => envInt(NAME, 7, { min: 1 })).toThrow(NAME);
  });
});
