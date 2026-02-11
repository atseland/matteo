"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter, useParams } from "next/navigation";
import { logout } from "@/app/(auth)/actions";

type Conversation = {
  id: string;
  title: string;
  updated_at: string;
};

type Props = {
  onClose?: () => void;
};

export function Sidebar({ onClose }: Props) {
  const router = useRouter();
  const params = useParams<{ id?: string }>();
  const activeId = params?.id;

  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const titlePollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const loadConversations = useCallback(async () => {
    const res = await fetch("/api/conversations");
    if (res.ok) {
      const data: Conversation[] = await res.json();
      setConversations(data);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Poll for title updates when any conversation is still "Ny samtale"
  useEffect(() => {
    const hasUntitled = conversations.some((c) => c.title === "Ny samtale");
    if (hasUntitled && !titlePollRef.current) {
      titlePollRef.current = setInterval(loadConversations, 3000);
    } else if (!hasUntitled && titlePollRef.current) {
      clearInterval(titlePollRef.current);
      titlePollRef.current = null;
    }
    return () => {
      if (titlePollRef.current) {
        clearInterval(titlePollRef.current);
        titlePollRef.current = null;
      }
    };
  }, [conversations, loadConversations]);

  async function handleNewConversation() {
    const res = await fetch("/api/conversations", { method: "POST" });
    if (res.ok) {
      const data: Conversation = await res.json();
      // Add to local state directly — no redundant loadConversations()
      setConversations((prev) => [data, ...prev]);
      router.push(`/chat/${data.id}`);
      onClose?.();
    }
  }

  function handleDelete(id: string) {
    setDeletingId(id);
  }

  function confirmDelete(id: string) {
    // Optimistic: remove from UI immediately
    const removed = conversations.find((c) => c.id === id);
    setConversations((prev) => prev.filter((c) => c.id !== id));
    setDeletingId(null);

    if (id === activeId) {
      router.push("/chat");
    }

    // Fire-and-forget — revert on error
    fetch(`/api/conversations/${id}`, { method: "DELETE" }).then((res) => {
      if (!res.ok && removed) {
        setConversations((prev) =>
          [...prev, removed].sort(
            (a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
          )
        );
      }
    });
  }

  return (
    <div
      className="flex h-full w-[260px] flex-col"
      style={{ background: "var(--sidebar-bg)" }}
    >
      {/* Header with new chat button */}
      <div className="flex items-center justify-between p-3">
        {/* Sidebar icon (matches ChatGPT) */}
        <button
          onClick={onClose}
          className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
          style={{ color: "var(--sidebar-text)" }}
          title="Lukk meny"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" />
            <path d="M9 3v18" />
          </svg>
        </button>

        {/* New chat */}
        <button
          onClick={handleNewConversation}
          className="flex h-10 w-10 items-center justify-center rounded-lg transition-colors hover:bg-[var(--sidebar-hover)]"
          style={{ color: "var(--sidebar-text)" }}
          title="Ny samtale"
        >
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 20h9" />
            <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
          </svg>
        </button>
      </div>

      {/* Conversation list */}
      <nav className="sidebar-scroll flex-1 overflow-y-auto px-2">
        {loading ? (
          <div className="space-y-1 p-2">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-10 animate-pulse rounded-lg"
                style={{ background: "var(--sidebar-hover)" }}
              />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p
            className="px-3 py-6 text-center text-sm"
            style={{ color: "var(--sidebar-text-muted)" }}
          >
            Ingen samtaler ennå
          </p>
        ) : (
          <ul className="space-y-0.5">
            {conversations.map((conv) => (
              <li key={conv.id} className="group relative">
                {deletingId === conv.id ? (
                  <div
                    className="flex items-center gap-1.5 rounded-lg p-2.5 text-sm"
                    style={{ background: "var(--sidebar-hover)" }}
                  >
                    <span
                      className="flex-1 truncate text-sm"
                      style={{ color: "#f87171" }}
                    >
                      Slett denne samtalen?
                    </span>
                    <button
                      onClick={() => confirmDelete(conv.id)}
                      className="rounded-md px-2.5 py-1 text-xs font-medium text-white transition-colors"
                      style={{ background: "#ef4444" }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = "#dc2626")}
                      onMouseLeave={(e) => (e.currentTarget.style.background = "#ef4444")}
                    >
                      Ja
                    </button>
                    <button
                      onClick={() => setDeletingId(null)}
                      className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors"
                      style={{ background: "var(--sidebar-active)", color: "var(--sidebar-text)" }}
                    >
                      Nei
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => {
                      router.push(`/chat/${conv.id}`);
                      onClose?.();
                    }}
                    className="flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm transition-colors"
                    style={{
                      background: conv.id === activeId ? "var(--sidebar-active)" : "transparent",
                      color: "var(--sidebar-text)",
                    }}
                    onMouseEnter={(e) => {
                      if (conv.id !== activeId) {
                        e.currentTarget.style.background = "var(--sidebar-hover)";
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (conv.id !== activeId) {
                        e.currentTarget.style.background = "transparent";
                      }
                    }}
                  >
                    <span className="flex-1 truncate">{conv.title}</span>

                    {/* Delete button — visible on hover */}
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(conv.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.stopPropagation();
                          handleDelete(conv.id);
                        }
                      }}
                      className="ml-1 hidden rounded-md p-1 transition-colors group-hover:flex"
                      style={{ color: "var(--sidebar-text-muted)" }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.color = "#f87171";
                        e.currentTarget.style.background = "var(--sidebar-hover)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.color = "var(--sidebar-text-muted)";
                        e.currentTarget.style.background = "transparent";
                      }}
                    >
                      <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" />
                      </svg>
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </nav>

      {/* Bottom section: logout */}
      <div
        className="border-t p-3"
        style={{ borderColor: "var(--sidebar-border)" }}
      >
        <button
          onClick={() => logout()}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm transition-colors"
          style={{ color: "var(--sidebar-text-muted)" }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = "var(--sidebar-hover)";
            e.currentTarget.style.color = "var(--sidebar-text)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
            e.currentTarget.style.color = "var(--sidebar-text-muted)";
          }}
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
