// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Sidebar } from "@/components/chat/Sidebar";
import { readHeld, saveHeld, type HeldQuestion } from "@/lib/client/held-question";
import ChatConversationPage from "./page";

const ID = "11111111-1111-4111-8111-111111111111";
const PHOTO = "22222222-2222-4222-8222-222222222222";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: ID }),
  usePathname: () => `/chat/${ID}`,
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
}));

const held: HeldQuestion = { text: "Hva gjør jeg nå?", limit: { scope: "student", limit: 40, guest: false } };

/** A server that has demo answers again, and answers POST /api/chat and the photo's HEAD as each test says. */
function server({ chat, head }: { chat?: () => Promise<Response>; head?: () => Promise<Response> } = {}) {
  const sent: string[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === "/api/chat") {
      sent.push(String(init?.body));
      return chat!();
    }
    if (init?.method === "HEAD") return head!();
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (url.endsWith("/messages")) return Response.json({ messages: [], hasMore: false, answering: false, title: "Samtale" });
    if (url === "/api/demo") return Response.json({ demo: { remaining: 5, dailyLimit: 40, usedUp: false } });
    if (url === "/api/ai") return Response.json({ selected: "demo" });
    if (url.startsWith("/api/conversations")) {
      return Response.json({ conversations: [{ id: ID, title: "Samtale", updated_at: new Date().toISOString() }], hasMore: false });
    }
    return new Response(null, { status: 404 });
  });
  return sent;
}

const input = () => screen.getByRole<HTMLTextAreaElement>("textbox");
const send = () => screen.getByRole<HTMLButtonElement>("button", { name: "Send" });
const restored = () => waitFor(() => expect(input().value).toBe(held.text));

beforeEach(() => {
  window.matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList;
  Element.prototype.scrollTo ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("sending a question that was kept", () => {
  it("keeps it stored until the server has taken it", async () => {
    saveHeld(ID, held);
    let answer!: (res: Response) => void;
    server({ chat: () => new Promise((resolve) => (answer = resolve)) });
    render(<ChatConversationPage />);
    await restored();
    fireEvent.click(send());
    expect(readHeld(ID)).toEqual(held);
    await waitFor(() => expect(answer).toBeDefined());
    await act(async () => answer(new Response("", { status: 200, headers: { "content-type": "text/event-stream" } })));
    await waitFor(() => expect(readHeld(ID)).toBeNull());
  });

  it("keeps it stored when the server turns it down, or never answers", async () => {
    for (const chat of [
      async () => Response.json({ error: "Det er mange som spør akkurat nå." }, { status: 503 }),
      async () => {
        throw new TypeError("offline");
      },
    ]) {
      saveHeld(ID, held);
      const sent = server({ chat });
      render(<ChatConversationPage />);
      await restored();
      fireEvent.click(send());
      await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
      expect(sent).toHaveLength(1);
      expect(readHeld(ID)).toEqual(held);
      cleanup();
    }
  });

  it("waits for its photo before anything can be sent", async () => {
    saveHeld(ID, { ...held, imageId: PHOTO });
    let found!: (res: Response) => void;
    server({ head: () => new Promise((resolve) => (found = resolve)) });
    render(<ChatConversationPage />);
    await restored();
    expect(screen.getByText(/Henter bildet fra det usendte spørsmålet/)).toBeTruthy();
    expect(send().disabled).toBe(true);
    await act(async () => found(new Response(null, { status: 200 })));
    expect(send().disabled).toBe(false);
    expect(screen.getByAltText("Valgt bilde").getAttribute("src")).toContain(PHOTO);
  });

  it("drops the late answer about the photo when the student has taken it off", async () => {
    saveHeld(ID, { ...held, imageId: PHOTO });
    let found!: (res: Response) => void;
    server({ head: () => new Promise((resolve) => (found = resolve)) });
    render(<ChatConversationPage />);
    await restored();
    fireEvent.click(screen.getByRole("button", { name: "Fjern bilde" }));
    await act(async () => found(new Response(null, { status: 200 })));
    expect(screen.queryByAltText("Valgt bilde")).toBeNull();
    expect(send().disabled).toBe(false);
  });
});

describe("deleting a conversation", () => {
  it("removes the question kept for it", async () => {
    saveHeld(ID, held);
    server();
    render(<Sidebar />);
    fireEvent.click(await screen.findByRole("button", { name: "Valg for «Samtale»" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Slett" }));
    fireEvent.click(screen.getByRole("button", { name: "Slett" }));
    await waitFor(() => expect(readHeld(ID)).toBeNull());
  });
});

describe("the board v2", () => {
  const fetched: string[] = [];
  function serve(board: boolean) {
    fetched.length = 0;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      fetched.push(url);
      if (url.includes("/messages")) {
        return Response.json({ messages: [], hasMore: false, answering: false, title: "Samtale", ...(board ? { board: true, steps: [] } : {}) });
      }
      if (url.endsWith("/board")) return Response.json({ version: 0, view: { fields: [], marks: [], legend: [] }, steps: [] });
      if (url === "/api/ai") return Response.json({ selected: "demo" });
      return new Response(null, { status: 404 });
    });
  }

  it("isn't asked for when it is off: the conversation opens as on main", async () => {
    serve(false);
    render(<ChatConversationPage />);
    await waitFor(() => expect(input()).toBeInTheDocument());
    expect(fetched.some((u) => u.endsWith("/board"))).toBe(false);
  });

  it("comes with the conversation when it is on", async () => {
    serve(true);
    render(<ChatConversationPage />);
    await waitFor(() => expect(input()).toBeInTheDocument());
    expect(fetched.filter((u) => u.endsWith("/board"))).toHaveLength(1);
  });
});
