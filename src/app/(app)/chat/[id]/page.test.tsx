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

  it("still shows a board the tutor wrote before it was turned on", async () => {
    // A conversation answered with the flag off: the board (v1) is in the answer's ui, mentioned in its text.
    const board = {
      kind: "board",
      id: "b1",
      title: "Derivasjon",
      lines: [
        { latex: "f(x)=x^2" },
        { latex: "f'(x)=2x", status: "riktig" },
      ],
      marks: [],
    };
    const answer = {
      id: "33333333-3333-4333-8333-333333333333",
      role: "assistant",
      content: "Se på tavla.\n\n[[tavle:b1]]",
      sources: [],
      image_id: null,
      model: null,
      cas_calls: 0,
      ui: [board],
      created_at: new Date().toISOString(),
    };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/messages")) return Response.json({ messages: [answer], hasMore: false, answering: false, title: "Samtale", board: true, steps: [] });
      if (url.endsWith("/board")) return Response.json({ version: 0, view: { fields: [], marks: [], legend: [] }, steps: [] });
      if (url === "/api/ai") return Response.json({ selected: "demo" });
      return new Response(null, { status: 404 });
    });
    render(<ChatConversationPage />);
    const show = await screen.findByRole("button", { name: /Derivasjon/ });
    fireEvent.click(show);
    await waitFor(() => expect(document.querySelector(".katex")?.closest("[data-board-inline]")).toBeTruthy());
  });

  it("comes with the conversation when it is on", async () => {
    serve(true);
    render(<ChatConversationPage />);
    await waitFor(() => expect(input()).toBeInTheDocument());
    expect(fetched.filter((u) => u.endsWith("/board"))).toHaveLength(1);
  });
});

describe("practice after a finished task (board v2)", () => {
  const OFFER = "44444444-4444-4444-8444-444444444444";
  const answer = {
    id: "33333333-3333-4333-8333-333333333333",
    role: "assistant",
    content: "Produktregelen: deriver én faktor om gangen og legg sammen.",
    sources: [],
    image_id: null,
    model: null,
    cas_calls: 0,
    ui: [{ kind: "ovelse", id: OFFER, template: "produkt-exp", level: 1, options: ["lignende"], version: 4 }],
    created_at: new Date().toISOString(),
  };
  const limit = { scope: "student" as const, limit: 40, guest: false };

  /** The conversation with the offer on its latest answer; `usedUp`: the demo has no answers left today. */
  function serve(chat: () => Promise<Response>, { usedUp = false } = {}) {
    const sent: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/chat") {
        sent.push(String(init?.body));
        return chat();
      }
      if (url.includes("/messages")) return Response.json({ messages: [answer], hasMore: false, answering: false, title: "Samtale", board: true, steps: [] });
      if (url.endsWith("/board")) return Response.json({ version: 4, view: { fields: [], marks: [], legend: [] }, steps: [] });
      if (url === "/api/demo") return Response.json({ demo: { remaining: usedUp ? 0 : 5, dailyLimit: 40, usedUp } });
      if (url === "/api/ai") return Response.json({ selected: "demo" });
      return new Response(null, { status: 404 });
    });
    return sent;
  }
  const usedUp = async () => Response.json({ error: "Du har brukt dagens svar i demoen.", code: "demo_used_up", demo: limit }, { status: 429 });

  it("keeps the press itself when the demo is used up, not its label as a question to type", async () => {
    serve(usedUp);
    render(<ChatConversationPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Prøv en lignende" }));
    await waitFor(() => expect(readHeld(ID)).toMatchObject({ practice: { choice: "lignende", offer: OFFER } }));
    // The input is hidden while the demo is used up, and holds nothing of it.
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { hidden: true }).value).toBe("");
  });

  it("gives a kept press back as the offer's button, which sends the practice again", async () => {
    saveHeld(ID, { text: "Prøv en lignende", practice: { choice: "lignende", offer: OFFER }, limit });
    let answered!: (res: Response) => void;
    const sent = serve(() => new Promise((resolve) => (answered = resolve)));
    render(<ChatConversationPage />);
    const button = await screen.findByRole("button", { name: "Prøv en lignende" });
    await waitFor(() => expect(readHeld(ID)).toBeNull());
    expect(input().value).toBe("");
    fireEvent.click(button);
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(JSON.parse(sent[0]).message.parts).toContainEqual({ type: "data-oving", data: { choice: "lignende", offer: OFFER } });
    await act(async () => answered(new Response("", { status: 200, headers: { "content-type": "text/event-stream" } })));
  });

  it("keeps the keyboard's focus on the board when the student says «Ferdig»", async () => {
    serve(usedUp);
    render(<ChatConversationPage />);
    const done = await screen.findByRole("button", { name: "Ferdig" });
    done.focus();
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Ferdig" })).toBeNull());
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.closest(".tavla2-flate")).toBeTruthy();
  });

  it("shows the answer buttons again when the server turns the student's message down", async () => {
    const asked = { ...answer, ui: [], content: "Hvilket tall nærmer f(x) seg?" };
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/chat") return Response.json({ error: "Du har sendt mange meldinger. Vent litt." }, { status: 429 });
      if (url.includes("/messages")) return Response.json({ messages: [asked], hasMore: false, answering: false, title: "Samtale", board: true, steps: [] });
      if (url.endsWith("/board")) {
        const step = { version: 3, n: 1, si: "Hvilket tall?", colours: [], valg: ["Et bestemt tall", "Vet ikke"], messageId: asked.id };
        return Response.json({ version: 3, view: { fields: [], marks: [], legend: [] }, steps: [step], stepId: "s3" });
      }
      if (url === "/api/ai") return Response.json({ selected: "demo" });
      return new Response(null, { status: 404 });
    });
    render(<ChatConversationPage />);
    await screen.findByRole("group", { name: "Svarvalg" });
    fireEvent.change(input(), { target: { value: "Jeg vet ikke helt" } });
    fireEvent.click(send());
    // Turned down: the message is back in the input, and the buttons it would have answered are there again.
    await waitFor(() => expect(input().value).toBe("Jeg vet ikke helt"));
    expect(await screen.findByRole("group", { name: "Svarvalg" })).toBeInTheDocument();
  });
});
