// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef, useImperativeHandle } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatInput, type ChatInputHandle } from "./ChatInput";
import type { MathInputHandle } from "./MathInput";

// MathLive's field, as a plain textarea holding its LaTeX: what the input does with it is what is tested.
vi.mock("./MathInput", () => ({
  MathInput: ({ value, onChange, label, ref }: { value: string; onChange: (v: string) => void; label: string; ref?: React.Ref<MathInputHandle> }) => {
    useImperativeHandle(ref, () => ({ focus: () => {}, setValue: (latex: string) => onChange(latex), keyboard: () => {} }), [onChange]);
    return <textarea aria-label={label} data-testid="matte" value={value} onChange={(e) => onChange(e.target.value)} />;
  },
}));

beforeEach(() => {
  window.localStorage.clear();
  window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as never;
  window.requestAnimationFrame = (fn) => {
    fn(0);
    return 0;
  };
});
afterEach(cleanup);

function setup() {
  const onSend = vi.fn();
  const ref = createRef<ChatInputHandle>();
  render(
    <ChatInput
      ref={ref}
      onSend={onSend}
      mathMode
      onStop={() => {}}
      onImageSelect={() => {}}
      onImageClear={() => {}}
      onImageError={() => {}}
      imagePreviewUrl={null}
    />
  );
  const toggle = () => fireEvent.click(screen.getByRole("button", { name: "Matte" }));
  const text = () => screen.queryByRole("textbox", { name: /^Melding til/ }) as HTMLTextAreaElement | null;
  const field = () => screen.queryByTestId("matte") as HTMLTextAreaElement | null;
  return { onSend, ref, toggle, text, field };
}

describe("the chat input's two editors", () => {
  it("keep their own drafts when the student switches between them", () => {
    const { toggle, text, field } = setup();
    fireEvent.change(text()!, { target: { value: "Hvorfor blir det slik?" } });
    toggle();
    fireEvent.change(field()!, { target: { value: "x^2e^{x}" } });
    toggle();
    expect(text()!.value).toBe("Hvorfor blir det slik?");
    toggle();
    expect(field()!.value).toBe("x^2e^{x}");
  });

  it("put a turned-down maths answer back in the field when it is empty", () => {
    const { ref, toggle, field } = setup();
    toggle();
    act(() => ref.current!.restore("$2x$"));
    expect(field()!.value).toBe("2x");
  });

  it("keep what was written while waiting, and every turned-down answer beside it until it is used or thrown away", () => {
    const { ref, toggle, field } = setup();
    toggle();
    fireEvent.change(field()!, { target: { value: "x^3" } });
    act(() => ref.current!.restore("$2x$"));
    act(() => ref.current!.restore("$3x^2$"));
    expect(field()!.value).toBe("x^3");
    const list = () => screen.getByRole("button", { name: /Hent tilbake \(\d\)/ });
    expect(list()).toHaveAccessibleName("Hent tilbake (2)");
    fireEvent.click(list());
    // Swapped: the answer goes in, what the field held is kept in its place.
    fireEvent.click(screen.getByRole("button", { name: "Sett inn svaret som ikke ble sendt: 2x" }));
    expect(field()!.value).toBe("2x");
    expect(list()).toHaveAccessibleName("Hent tilbake (2)");
    fireEvent.click(list());
    expect(screen.getByRole("button", { name: "Sett inn det du skrev: x^3" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Forkast svaret som ikke ble sendt: 3x^2" }));
    expect(list()).toHaveAccessibleName("Hent tilbake (1)");
  });

  it("put a turned-down maths answer back in maths mode, keeping the text the student wrote meanwhile", () => {
    const { ref, text, field } = setup();
    fireEvent.change(text()!, { target: { value: "Er dette riktig?" } });
    act(() => ref.current!.restore("$2x$"));
    expect(field()!.value).toBe("2x");
    fireEvent.click(screen.getByRole("button", { name: "Matte" }));
    expect(text()!.value).toBe("Er dette riktig?");
  });

  it("put a turned-down text back in the text input with what was written since, also from maths mode", () => {
    const { ref, toggle, text, field } = setup();
    toggle();
    fireEvent.change(field()!, { target: { value: "x^3" } });
    act(() => ref.current!.restore("Hva er produktregelen?"));
    expect(text()!.value).toBe("Hva er produktregelen?");
    toggle();
    expect(field()!.value).toBe("x^3");
  });
});
