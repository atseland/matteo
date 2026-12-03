import { describe, expect, it, vi } from "vitest";
import { returnFocus } from "./focus";

const element = (isConnected: boolean, tagName = "BUTTON") => ({ isConnected, tagName, focus: vi.fn() });
const as = (e: ReturnType<typeof element>) => e as unknown as HTMLElement;

describe("returnFocus", () => {
  it("goes back to what opened the dialog", () => {
    const trigger = element(true);
    const header = element(true);
    returnFocus(as(trigger), () => as(header));
    expect(trigger.focus).toHaveBeenCalled();
    expect(header.focus).not.toHaveBeenCalled();
  });

  it("goes to the fallback when the trigger has left the page, or there was none", () => {
    for (const trigger of [element(false), element(true, "BODY"), null]) {
      const header = element(true);
      returnFocus(trigger && as(trigger), () => as(header));
      expect(header.focus).toHaveBeenCalled();
    }
  });
});
