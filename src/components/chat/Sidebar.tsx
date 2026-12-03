"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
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
  "flex h-10 w-10 items-center justify-center rounded-lg text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover)] pointer-coarse:h-11 pointer-coarse:w-11";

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
    const reload = () => void loadConversations();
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
  }, [loadConversations]);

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
    router.replace("/login");
    router.refresh();
  }

  const groups = groupByDay(conversations);

  return (
    <div className="flex h-full w-[260px] flex-col bg-[var(--sidebar-bg)]">
      <div className="flex items-center justify-between p-3">
        <button onClick={onClose} className={iconButton} title="Lukk meny" aria-label="Lukk meny">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
          </svg>
        </button>
        <button onClick={handleNewConversation} className={iconButton} title="Ny samtale" aria-label="Ny samtale">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" />
            <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
          </svg>
        </button>
      </div>

      <nav className="sidebar-scroll flex-1 overflow-y-auto px-2 pb-2" aria-label="Samtaler">
        {listError && (
          <p role="alert" className="mx-1 mb-2 rounded-lg bg-[var(--sidebar-hover)] px-3 py-2 text-xs text-red-400">
            {listError}
          </p>
        )}
        {loading ? (
          <div className="space-y-1 p-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded-lg bg-[var(--sidebar-hover)]" />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-[var(--sidebar-text-muted)]">
            Ingen samtaler ennå
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.label} aria-label={group.label} className="mb-3">
              <h2 className="px-3 pb-1 pt-2 text-xs font-medium text-[var(--sidebar-text-muted)]">{group.label}</h2>
              <ul className="space-y-0.5">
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
          ))
        )}
        {hasMore && !loading && (
          <button
            type="button"
            onClick={() => void loadMore()}
            disabled={loadingMore}
            className="mx-1 mb-2 w-[calc(100%-0.5rem)] rounded-lg px-3 py-2.5 text-sm text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)] disabled:opacity-60 pointer-coarse:min-h-11"
          >
            {loadingMore ? "Henter …" : "Vis eldre samtaler"}
          </button>
        )}
      </nav>

      <div className="space-y-0.5 border-t border-[var(--sidebar-border)] p-3 text-sm">
        <Link
          href="/settings"
          onClick={onClose}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)] pointer-coarse:py-3"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          Innstillinger
        </Link>
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)] pointer-coarse:py-3"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
          Logg ut
        </button>
      </div>
    </div>
  );
}

type Mode = "idle" | "menu" | "renaming" | "confirmDelete";

const smallButton =
  "rounded-md px-2.5 py-1 text-xs font-medium pointer-coarse:min-h-11 pointer-coarse:px-3.5 pointer-coarse:text-sm";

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
          className="flex flex-wrap items-center gap-1.5 rounded-lg bg-[var(--sidebar-hover)] p-2.5 text-sm"
          onKeyDown={(e) => e.key === "Escape" && closeAndFocusTrigger()}
        >
          <span className="min-w-0 flex-1 text-red-400">Slette samtalen?</span>
          <button onClick={onDelete} className={`${smallButton} bg-red-500 text-white hover:bg-red-600`}>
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
        className={`flex items-center rounded-lg text-sm text-[var(--sidebar-text)] transition-colors ${
          active ? "bg-[var(--sidebar-active)]" : "hover:bg-[var(--sidebar-hover)]"
        }`}
      >
        <Link
          href={`/chat/${conversation.id}`}
          onClick={onNavigate}
          className="flex min-w-0 flex-1 items-baseline gap-2 py-2.5 pl-3 pointer-coarse:py-3"
          aria-current={active ? "page" : undefined}
        >
          <span className="min-w-0 flex-1 truncate">{conversation.title}</span>
          {date && <span className="shrink-0 text-xs text-[var(--sidebar-text-muted)]">{date}</span>}
        </Link>
        <button
          ref={triggerRef}
          onClick={() => setMode(menuOpen ? "idle" : "menu")}
          aria-label={`Valg for «${conversation.title}»`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? menuId : undefined}
          className={`mx-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--sidebar-text-muted)] transition-opacity hover:bg-[var(--sidebar-active)] hover:text-[var(--sidebar-text)] focus-visible:opacity-100 pointer-coarse:h-11 pointer-coarse:w-11 ${
            active || menuOpen
              ? ""
              : "pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100"
          }`}
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <circle cx="5" cy="12" r="1.75" />
            <circle cx="12" cy="12" r="1.75" />
            <circle cx="19" cy="12" r="1.75" />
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
          className="absolute right-1 top-full z-20 mt-1 w-44 overflow-hidden rounded-xl border border-[var(--sidebar-border)] bg-[var(--sidebar-active)] py-1 text-sm text-[var(--sidebar-text)] shadow-lg"
        >
          <button
            role="menuitem"
            onClick={() => setMode("renaming")}
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[var(--sidebar-hover)] focus-visible:bg-[var(--sidebar-hover)] focus-visible:outline-none pointer-coarse:min-h-11"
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
            className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-red-400 hover:bg-[var(--sidebar-hover)] focus-visible:bg-[var(--sidebar-hover)] focus-visible:outline-none pointer-coarse:min-h-11"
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
      className="rounded-lg bg-[var(--sidebar-hover)] p-1.5"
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
        className="w-full rounded-md border border-[var(--sidebar-border)] bg-[var(--sidebar-bg)] px-2.5 py-1.5 text-base text-[var(--sidebar-text)] outline-none focus:border-[var(--sidebar-text-muted)] pointer-fine:text-sm"
      />
    </form>
  );
}
