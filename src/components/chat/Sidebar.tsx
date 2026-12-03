"use client";

import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DemoResponse } from "@/app/api/demo/route";
import { clearAllHeld, clearHeld } from "@/lib/client/held-question";
import { Wordmark } from "@/components/brand/Logo";
import { authClient } from "@/lib/auth-client";
import {
  CONVERSATIONS_CHANGED,
  createConversation,
  mergeConversations,
  notifyConversationsChanged,
} from "@/lib/client/conversations";
import type { Conversation } from "@/lib/repo/conversations";

type Props = {
  onClose?: () => void;
};

const iconButton =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover)]";

const footerLink =
  "flex min-h-11 w-full items-center gap-2.5 rounded-[10px] px-3 text-left text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover)]";

/** Matches the length the server accepts (MAX_TITLE_LENGTH in the repository). */
const MAX_TITLE_LENGTH = 100;

type Group = { label: string; items: Conversation[]; showDate: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;
const shortDate = new Intl.DateTimeFormat("nb-NO", { day: "numeric", month: "short" });

/** Group conversations by when they were last used: today, yesterday, this week, this month, older. */
function groupByDay(conversations: Conversation[], now = new Date()): Group[] {
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: Group[] = [
    { label: "I dag", items: [], showDate: false },
    { label: "I går", items: [], showDate: false },
    { label: "Siste 7 dager", items: [], showDate: true },
    { label: "Siste 30 dager", items: [], showDate: true },
    { label: "Eldre", items: [], showDate: true },
  ];
  for (const conversation of conversations) {
    const time = new Date(conversation.updated_at).getTime();
    const index =
      time >= startOfToday ? 0
      : time >= startOfToday - DAY_MS ? 1
      : time >= startOfToday - 6 * DAY_MS ? 2
      : time >= startOfToday - 29 * DAY_MS ? 3
      : 4;
    groups[index].items.push(conversation);
  }
  return groups.filter((g) => g.items.length > 0);
}

export function Sidebar({ onClose }: Props) {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const activeId = params?.id;
  const onSettings = usePathname() === "/settings";

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const lastLoad = useRef(0);

  // The server sends the newest conversations in pages; older pages are fetched on request and kept when the first
  // page is fetched again.
  const listRef = useRef<Conversation[]>([]);
  useEffect(() => {
    listRef.current = conversations;
  });
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // The demo tutor's answers left today, for a student without an AI account of their own.
  const [demo, setDemo] = useState<DemoResponse["demo"]>(null);

  const loadDemo = useCallback(async () => {
    const res = await fetch("/api/demo", { cache: "no-store" }).catch(() => null);
    if (res?.ok) setDemo(((await res.json()) as DemoResponse).demo);
  }, []);

  const loadConversations = useCallback(async () => {
    lastLoad.current = Date.now();
    const res = await fetch("/api/conversations").catch(() => null);
    if (res?.ok) {
      const page: { conversations: Conversation[]; hasMore: boolean } = await res.json();
      const oldest = page.conversations.at(-1)?.updated_at;
      // Older pages already loaded stay (by id; the rows just fetched win, so nothing shows twice).
      const keep =
        page.hasMore && oldest
          ? listRef.current.filter((c) => Date.parse(c.updated_at) < Date.parse(oldest))
          : [];
      setConversations(mergeConversations(keep, page.conversations));
      // Older pages already loaded stay, and their "more" stays with them.
      if (keep.length === 0) setHasMore(page.hasMore);
    }
    setLoading(false);
  }, []);

  async function loadMore() {
    const last = conversations.at(-1);
    if (!last || loadingMore) return;
    setLoadingMore(true);
    setListError(null);
    const res = await fetch(`/api/conversations?before=${last.id}`).catch(() => null);
    if (res?.ok) {
      const page: { conversations: Conversation[]; hasMore: boolean } = await res.json();
      setConversations((current) => mergeConversations(current, page.conversations));
      setHasMore(page.hasMore);
    } else {
      setListError("Kunne ikke hente eldre samtaler. Prøv igjen.");
    }
    setLoadingMore(false);
  }

  // Reload when a chat creates a conversation or a reply sets its title, and when the student comes back to the
  // window: the other device (phone or laptop) may have changed the list in the meantime.
  useEffect(() => {
    void loadConversations();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the state is set after the fetch, not synchronously
    void loadDemo();
    const reload = () => {
      void loadConversations();
      void loadDemo();
    };
    const reloadIfStale = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoad.current > 2000) reload();
    };
    window.addEventListener(CONVERSATIONS_CHANGED, reload);
    window.addEventListener("focus", reloadIfStale);
    document.addEventListener("visibilitychange", reloadIfStale);
    return () => {
      window.removeEventListener(CONVERSATIONS_CHANGED, reload);
      window.removeEventListener("focus", reloadIfStale);
      document.removeEventListener("visibilitychange", reloadIfStale);
    };
  }, [loadConversations, loadDemo]);

  async function handleNewConversation() {
    // The server hands back an empty conversation the student already has, if there is one.
    const conversation = await createConversation();
    if (conversation) {
      router.push(`/chat/${conversation.id}`);
      onClose?.();
    }
  }

  async function deleteConversation(id: string) {
    setListError(null);
    // Optimistic: remove from the list at once, restore if the request fails.
    const removed = conversations.find((c) => c.id === id);
    setConversations((prev) => prev.filter((c) => c.id !== id));

    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      if (removed) {
        setConversations((prev) =>
          [...prev, removed].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        );
      }
      // 409: the tutor is still writing an answer in it, and the server says so in Norwegian.
      const body = res?.status === 409 ? await res.json().catch(() => null) : null;
      setListError(body?.error ?? "Kunne ikke slette samtalen. Prøv igjen.");
      return;
    }
    // A question kept for later goes with its conversation.
    clearHeld(id);
    // Navigate only after the delete, or /chat could redirect back to this conversation.
    if (id === activeId) router.push("/chat");
  }

  async function renameConversation(id: string, title: string) {
    setListError(null);
    const previous = conversations.find((c) => c.id === id)?.title;
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title } : c)));

    const res = await fetch(`/api/conversations/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      if (previous !== undefined) {
        setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, title: previous } : c)));
      }
      setListError(body?.error && res?.status === 400 ? body.error : "Kunne ikke endre navnet. Prøv igjen.");
      return;
    }
    notifyConversationsChanged();
  }

  async function handleLogout() {
    await authClient.signOut();
    // Questions kept for later belong to the one who logs out.
    clearAllHeld();
    router.replace("/login");
    router.refresh();
  }

  const groups = groupByDay(conversations);

  return (
    <div className="on-dark flex h-full w-[272px] flex-col gap-5 bg-[var(--sidebar-bg)] shadow-[inset_-1px_0_0_var(--sidebar-edge)] px-3 pt-4 text-[0.9375rem] leading-snug text-[var(--sidebar-text)]">
      <div className="flex min-h-11 items-center justify-between gap-2 pl-2">
        <Link href="/chat" onClick={onClose} className="flex min-h-11 items-center rounded-lg" aria-label="Matteo, til chatten">
          <Wordmark onDark />
        </Link>
        {onClose && (
          <button onClick={onClose} className={iconButton} title="Lukk menyen" aria-label="Lukk menyen">
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={handleNewConversation}
        className="flex min-h-11 items-center gap-2.5 rounded-xl border border-[var(--sidebar-control)] px-3 font-medium transition-colors hover:bg-[var(--sidebar-hover)]"
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M12 5v14M5 12h14" />
        </svg>
        Ny samtale
      </button>

      <nav className="sidebar-scroll -mx-1 min-h-0 flex-1 overflow-y-auto px-1" aria-label="Samtaler">
        {listError && (
          <p role="alert" className="mb-2 rounded-lg bg-[var(--sidebar-hover)] px-3 py-2 text-sm text-[#ffb4a8]">
            {listError}
          </p>
        )}
        {loading ? (
          <div className="space-y-1">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-11 animate-pulse rounded-[10px] bg-[var(--sidebar-hover)]" />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-3 py-6 text-center text-[var(--sidebar-text-muted)]">Ingen samtaler ennå</p>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((group) => (
              <section key={group.label} aria-label={group.label}>
                <h2 className="px-3 pb-0.5 pt-1 text-[0.8125rem] font-medium text-[var(--sidebar-text-muted)]">{group.label}</h2>
                <ul className="flex flex-col gap-0.5">
                  {group.items.map((conv) => (
                    <ConversationItem
                      key={conv.id}
                      conversation={conv}
                      active={conv.id === activeId}
                      date={group.showDate ? shortDate.format(new Date(conv.updated_at)) : null}
                      onNavigate={onClose}
                      onRename={(title) => void renameConversation(conv.id, title)}
                      onDelete={() => void deleteConversation(conv.id)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
        {hasMore && !loading && (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="mt-2 min-h-11 w-full rounded-[10px] px-3 text-left text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)] disabled:opacity-60"
          >
            {loadingMore ? "Henter …" : "Vis eldre samtaler"}
          </button>
        )}
      </nav>

      <div className="-mx-3 flex flex-col gap-0.5 border-t border-[var(--sidebar-border)] px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        {demo && (
          <p className="px-3 pb-2 pt-1 text-[0.8125rem] text-[var(--sidebar-text-muted)]">
            {demo.usedUp ? "Demoen er brukt opp for i dag" : `Demo: ${demo.remaining} av ${demo.dailyLimit} svar igjen i dag`}
          </p>
        )}
        <Link
          href="/settings"
          onClick={onClose}
          aria-current={onSettings ? "page" : undefined}
          className={`${footerLink} ${onSettings ? "bg-[var(--sidebar-active)] font-semibold" : ""}`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10" />
            <circle cx="16" cy="7" r="2" />
            <circle cx="8" cy="17" r="2" />
          </svg>
          Innstillinger
        </Link>
        <button type="button" onClick={handleLogout} className={footerLink}>
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10 4H5v16h5M14 8l4 4-4 4M18 12H9" />
          </svg>
          Logg ut
        </button>
      </div>
    </div>
  );
}

type Mode = "idle" | "menu" | "renaming" | "confirmDelete";

const smallButton = "min-h-11 rounded-[10px] px-3.5 text-sm font-medium";

/**
 * One conversation in the list, with a "…" menu to rename or delete it. The menu button is always there on touch
 * screens and for the keyboard; with a mouse it shows on hover so the list stays calm.
 */
function ConversationItem({
  conversation,
  active,
  date,
  onNavigate,
  onRename,
  onDelete,
}: {
  conversation: Conversation;
  active: boolean;
  date: string | null;
  onNavigate?: () => void;
  onRename: (title: string) => void;
  onDelete: () => void;
}) {
  const [mode, setMode] = useState<Mode>("idle");
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = `samtale-meny-${conversation.id}`;

  // Close the menu on a click or tap outside it.
  useEffect(() => {
    if (mode !== "menu") return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) setMode("idle");
    };
    document.addEventListener("pointerdown", onPointerDown);
    menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    menuRef.current?.scrollIntoView({ block: "nearest" });
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [mode]);

  function closeAndFocusTrigger() {
    setMode("idle");
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  function onMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape") {
      e.preventDefault();
      closeAndFocusTrigger();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if (e.key === "Tab") {
      setMode("idle");
    }
  }

  if (mode === "renaming") {
    return (
      <li>
        <RenameForm
          initial={conversation.title}
          onDone={(title, refocus) => {
            if (title !== null && title !== conversation.title) onRename(title);
            if (refocus) closeAndFocusTrigger();
            else setMode("idle");
          }}
        />
      </li>
    );
  }

  if (mode === "confirmDelete") {
    return (
      <li>
        <div
          role="group"
          aria-label={`Slette «${conversation.title}»?`}
          className="flex flex-wrap items-center gap-1.5 rounded-[10px] bg-[var(--sidebar-hover)] p-2 text-sm"
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault(); // or the drawer around the list closes too
            closeAndFocusTrigger();
          }}
        >
          <span className="min-w-0 flex-1 px-1 text-[var(--sidebar-text)]">Slette samtalen?</span>
          <button onClick={onDelete} className={`${smallButton} bg-[#b42318] text-white hover:bg-[#8f1c13]`}>
            Slett
          </button>
          <button
            autoFocus
            onClick={closeAndFocusTrigger}
            className={`${smallButton} bg-[var(--sidebar-active)] text-[var(--sidebar-text)]`}
          >
            Avbryt
          </button>
        </div>
      </li>
    );
  }

  const menuOpen = mode === "menu";

  return (
    <li className="group relative">
      <div
        className={`flex items-center rounded-[10px] text-[var(--sidebar-text)] transition-colors ${
          active ? "bg-[var(--sidebar-active)] font-semibold" : "hover:bg-[var(--sidebar-hover)]"
        }`}
      >
        <Link
          href={`/chat/${conversation.id}`}
          onClick={onNavigate}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-[10px] pl-3"
          aria-current={active ? "page" : undefined}
        >
          <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
          {date && <span className="shrink-0 text-[0.8125rem] font-normal text-[var(--sidebar-text-muted)]">{date}</span>}
        </Link>
        <button
          ref={triggerRef}
          onClick={() => setMode(menuOpen ? "idle" : "menu")}
          aria-label={`Valg for «${conversation.title}»`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--sidebar-text)] transition-opacity hover:bg-[var(--sidebar-active)] focus-visible:opacity-100 ${
            active || menuOpen
              ? ""
              : "pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100"
          }`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.8" />
            <circle cx="12" cy="12" r="1.8" />
            <circle cx="19" cy="12" r="1.8" />
          </svg>
        </button>
      </div>

      {menuOpen && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`Valg for «${conversation.title}»`}
          onKeyDown={onMenuKeyDown}
          className="absolute right-1 top-full z-20 mt-1 w-48 overflow-hidden rounded-xl border border-[var(--sidebar-border)] bg-[var(--sidebar-active)] py-1 text-[var(--sidebar-text)] shadow-lg"
        >
          <button
            role="menuitem"
            onClick={() => setMode("renaming")}
            className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left hover:bg-[var(--sidebar-hover)] focus-visible:bg-[var(--sidebar-hover)] focus-visible:outline-offset-[-3px]"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 20h9" />
              <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
            </svg>
            Gi nytt navn
          </button>
          <button
            role="menuitem"
            onClick={() => setMode("confirmDelete")}
            className="flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-[#ffb4a8] hover:bg-[var(--sidebar-hover)] focus-visible:bg-[var(--sidebar-hover)] focus-visible:outline-offset-[-3px]"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <polyline points="3 6 5 6 21 6" />
              <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
            </svg>
            Slett
          </button>
        </div>
      )}
    </li>
  );
}

/**
 * Inline title editor. Enter or leaving the field saves; Escape cancels. `onDone(null)` means no change; `refocus`
 * is false when the student left the field by going somewhere else, so focus isn't pulled back.
 */
function RenameForm({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (title: string | null, refocus: boolean) => void;
}) {
  const [value, setValue] = useState(initial);
  const finished = useRef(false);

  function finish(save: boolean, refocus: boolean) {
    if (finished.current) return;
    finished.current = true;
    const title = value.replace(/\s+/g, " ").trim();
    onDone(save && title ? title : null, refocus);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        finish(true, true);
      }}
      className="rounded-[10px] bg-[var(--sidebar-hover)] p-1.5"
    >
      <input
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true, false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            finish(false, true);
          }
        }}
        maxLength={MAX_TITLE_LENGTH}
        enterKeyHint="done"
        aria-label="Nytt navn på samtalen"
        className="min-h-11 w-full rounded-lg border border-[var(--sidebar-control)] bg-[var(--sidebar-bg)] px-2.5 text-base text-[var(--sidebar-text)]"
      />
    </form>
  );
}
