// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ConversationHiddenContext } from "@/components/tavla/chat";
import type { ChatUIMessage } from "@/lib/chat-types";
import { MessageList } from "./MessageList";

afterEach(cleanup);

const messages: ChatUIMessage[] = [{ id: "q1", role: "user", parts: [{ type: "text", text: "Hei" }] }];

describe("a list of messages that was out of sight", () => {
  it("goes to the newest message when it comes back into view", () => {
    window.matchMedia = (() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as never;
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    const view = (hidden: boolean) => (
      <ConversationHiddenContext.Provider value={hidden}>
        <MessageList messages={messages} />
      </ConversationHiddenContext.Provider>
    );
    const { container, rerender } = render(view(true));
    // jsdom measures nothing: the list is 600 px of messages in a 200 px box once it is in view.
    const box = container.firstElementChild!;
    Object.defineProperties(box, { scrollHeight: { value: 600 }, clientHeight: { value: 200 } });
    scrollTo.mockClear();
    rerender(view(false));
    expect(scrollTo).toHaveBeenCalledWith({ top: 400, behavior: "instant" });
  });
});
