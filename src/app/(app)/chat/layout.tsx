"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChatTitleContext } from "@/components/chat/chat-title";
import { Sidebar } from "@/components/chat/Sidebar";
import { GuestBanner } from "@/components/guest/GuestBanner";
import { createConversation } from "@/lib/client/conversations";

export default function ChatLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const tutor = useTutorName();
  const router = useRouter();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [title, setTitle] = useState<string | null>(null);

  async function handleNewConversation() {
    const conversation = await createConversation();
    if (conversation) router.push(`/chat/${conversation.id}`);
  }

  return (
    // dvh: on phones, 100vh is taller than what is visible, and would hide the input behind the browser's toolbar.
    <div className="flex h-dvh overflow-hidden">
      {/* Desktop sidebar — always visible */}
      <div className="hidden md:block">
        <Sidebar />
      </div>

      {/* Mobile sidebar — overlay */}
      {sidebarOpen && (
        <>
          <div
            className="fixed inset-0 z-40 bg-black/50 backdrop-blur-[2px] md:hidden"
            onClick={() => setSidebarOpen(false)}
          />
          <div className="fixed inset-y-0 left-0 z-50 md:hidden animate-fade-in">
            <Sidebar onClose={() => setSidebarOpen(false)} />
          </div>
        </>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col bg-[var(--surface)]">
        {/* Mobile header */}
        <div className="flex items-center gap-3 px-3 py-2.5 md:hidden">
          <button
            onClick={() => setSidebarOpen(true)}
            aria-label="Åpne meny"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)]"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <path d="M9 3v18" />
            </svg>
          </button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-[var(--text-primary)]">
            {title ?? tutor}
          </h1>

          <button
            onClick={handleNewConversation}
            aria-label="Ny samtale"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-secondary)]"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 20h9" />
              <path d="M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z" />
            </svg>
          </button>
        </div>

        <GuestBanner />

        <ChatTitleContext.Provider value={setTitle}>{children}</ChatTitleContext.Provider>
      </div>
    </div>
  );
}
