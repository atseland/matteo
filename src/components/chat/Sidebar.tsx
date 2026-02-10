"use client";

import { useEffect, useState, useCallback } from "react";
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

  // Refresh sidebar when active conversation changes (e.g. title updated)
  useEffect(() => {
    if (activeId) {
      loadConversations();
    }
  }, [activeId, loadConversations]);

  async function handleNewConversation() {
    const res = await fetch("/api/conversations", { method: "POST" });
    if (res.ok) {
      const data = await res.json();
      router.push(`/chat/${data.id}`);
      onClose?.();
      loadConversations();
    }
  }

  async function handleDelete(id: string) {
    setDeletingId(id);
  }

  async function confirmDelete(id: string) {
    await fetch(`/api/conversations/${id}`, { method: "DELETE" });
    setDeletingId(null);

    // If deleting the active conversation, navigate to /chat
    if (id === activeId) {
      router.push("/chat");
    }
    loadConversations();
  }

  return (
    <div className="flex h-full w-64 flex-col border-r bg-gray-50">
      <div className="border-b p-4">
        <button
          onClick={handleNewConversation}
          className="w-full rounded bg-blue-600 px-4 py-2 text-sm text-white hover:bg-blue-700"
        >
          + Ny samtale
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto p-2">
        {loading ? (
          <div className="space-y-2 p-2">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-10 animate-pulse rounded bg-gray-200" />
            ))}
          </div>
        ) : conversations.length === 0 ? (
          <p className="p-4 text-center text-sm text-gray-400">
            Ingen samtaler ennå
          </p>
        ) : (
          <ul className="space-y-1">
            {conversations.map((conv) => (
              <li key={conv.id} className="relative group">
                {deletingId === conv.id ? (
                  <div className="flex items-center gap-1 rounded bg-red-50 p-2 text-sm">
                    <span className="flex-1 truncate text-red-700">
                      Slett?
                    </span>
                    <button
                      onClick={() => confirmDelete(conv.id)}
                      className="rounded bg-red-600 px-2 py-0.5 text-xs text-white hover:bg-red-700"
                    >
                      Ja
                    </button>
                    <button
                      onClick={() => setDeletingId(null)}
                      className="rounded bg-gray-200 px-2 py-0.5 text-xs hover:bg-gray-300"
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
                    className={`flex w-full items-center rounded px-3 py-2 text-left text-sm transition-colors ${
                      conv.id === activeId
                        ? "bg-blue-100 text-blue-800"
                        : "text-gray-700 hover:bg-gray-100"
                    }`}
                  >
                    <span className="flex-1 truncate">{conv.title}</span>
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
                      className="ml-2 hidden rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-red-500 group-hover:block"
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

      <div className="border-t p-4">
        <button
          onClick={() => logout()}
          className="w-full rounded px-4 py-2 text-sm text-gray-600 hover:bg-gray-100"
        >
          Logg ut
        </button>
      </div>
    </div>
  );
}
