"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { authClient } from "@/lib/auth-client";
import {
  CONVERSATIONS_CHANGED,
  createConversation,
} from "@/lib/client/conversations";
import type { Conversation } from "@/lib/repo/conversations";

type Props = {
  onClose?: () => void;
};

const iconButton =
  "flex h-10 w-10 items-center justify-center rounded-lg text-[var(--sidebar-text)] transition-colors hover:bg-[var(--sidebar-hover)]";

export function Sidebar({ onClose }: Props) {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const activeId = params?.id;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/conversations");
    if (res.ok) setConversations(await res.json());
    setLoading(false);
  }, []);

  // Reload when a chat creates a conversation or a reply sets its title.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void loadConversations();
    const reload = () => void loadConversations();
    window.addEventListener(CONVERSATIONS_CHANGED, reload);
    return () => window.removeEventListener(CONVERSATIONS_CHANGED, reload);
  }, [loadConversations]);

  async function handleNewConversation() {
    const conversation = await createConversation();
    if (conversation) {
      router.push(`/chat/${conversation.id}`);
      onClose?.();
    }
  }

  async function confirmDelete(id: string) {
    // Optimistic: remove from the list at once, restore if the request fails.
    const removed = conversations.find((c) => c.id === id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setDeletingId(null);

    const res = await fetch(`/api/conversations/${id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      if (removed) {
        setConversations((prev) =>
          [...prev, removed].sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        );
      }
      return;
    }
    // Navigate only after the delete, or /chat could redirect back to this conversation.
    if (id === activeId) router.push("/chat");
  }

  async function handleLogout() {
    await authClient.signOut();
    router.replace("/login");
    router.refresh();
  }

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

      <nav className="sidebar-scroll flex-1 overflow-y-auto px-2" aria-label="Samtaler">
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
          <ul className="space-y-0.5">
            {conversations.map((conv) => (
              <li key={conv.id} className="group relative">
                {deletingId === conv.id ? (
                  <div className="flex items-center gap-1.5 rounded-lg bg-[var(--sidebar-hover)] p-2.5 text-sm">
                    <span className="flex-1 truncate text-red-400">Slett denne samtalen?</span>
                    <button
                      onClick={() => confirmDelete(conv.id)}
                      className="rounded-md bg-red-500 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-600"
                    >
                      Ja
                    </button>
                    <button
                      onClick={() => setDeletingId(null)}
                      className="rounded-md bg-[var(--sidebar-active)] px-2.5 py-1 text-xs font-medium text-[var(--sidebar-text)]"
                    >
                      Nei
                    </button>
                  </div>
                ) : (
                  <div
                    className={`flex items-center rounded-lg text-sm text-[var(--sidebar-text)] transition-colors ${
                      conv.id === activeId ? "bg-[var(--sidebar-active)]" : "hover:bg-[var(--sidebar-hover)]"
                    }`}
                  >
                    <Link
                      href={`/chat/${conv.id}`}
                      onClick={onClose}
                      className="flex-1 truncate px-3 py-2.5"
                      aria-current={conv.id === activeId ? "page" : undefined}
                    >
                      {conv.title}
                    </Link>
                    <button
                      onClick={() => setDeletingId(conv.id)}
                      className="mr-1.5 hidden rounded-md p-1 text-[var(--sidebar-text-muted)] hover:bg-[var(--sidebar-hover)] hover:text-red-400 focus:flex group-hover:flex"
                      aria-label={`Slett «${conv.title}»`}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                      </svg>
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </nav>

      <div className="space-y-0.5 border-t border-[var(--sidebar-border)] p-3 text-sm">
        <Link
          href="/settings"
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)]"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
          </svg>
          AI-tilkobling
        </Link>
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-[var(--sidebar-text-muted)] transition-colors hover:bg-[var(--sidebar-hover)] hover:text-[var(--sidebar-text)]"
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
