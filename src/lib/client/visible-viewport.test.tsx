// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useVisibleViewport } from "./visible-viewport";

/** A phone's visual viewport: what is visible of the page, less the keyboard. */
class FakeViewport extends EventTarget {
  height = 844;
  offsetTop = 0;
  scale = 1;
  set(next: Partial<Pick<FakeViewport, "height" | "offsetTop" | "scale">>) {
    Object.assign(this, next);
    this.dispatchEvent(new Event("resize"));
  }
}

function Shell() {
  useVisibleViewport();
  return null;
}

const css = (name: string) => document.documentElement.style.getPropertyValue(name);

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "visualViewport");
});

describe("the visible part of the page", () => {
  it("follows the phone's own keyboard: the height left above it and where it starts", () => {
    const viewport = new FakeViewport();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    render(<Shell />);
    expect(css("--synlig-hoyde")).toBe("844px");
    act(() => viewport.set({ height: 500, offsetTop: 120 }));
    expect(css("--synlig-hoyde")).toBe("500px");
    expect(css("--synlig-topp")).toBe("120px");
  });

  it("lets the page be the page while the student zooms in, and when it goes", () => {
    const viewport = new FakeViewport();
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true });
    const { unmount } = render(<Shell />);
    act(() => viewport.set({ height: 400, scale: 2 }));
    expect(css("--synlig-hoyde")).toBe("");
    act(() => viewport.set({ height: 844, scale: 1 }));
    expect(css("--synlig-hoyde")).toBe("844px");
    unmount();
    expect(css("--synlig-hoyde")).toBe("");
    expect(css("--synlig-topp")).toBe("");
  });

  it("is the whole screen where the browser has no visual viewport", () => {
    render(<Shell />);
    expect(css("--synlig-hoyde")).toBe("");
  });
});
