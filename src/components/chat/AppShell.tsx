"use client";

import { useTutorName } from "@/lib/client/tutor-name";
import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import { ChatHeaderActionsContext, ChatTitleContext } from "@/components/chat/chat-title";
import { MobileDrawer } from "@/components/chat/MobileDrawer";
import { GuestBanner } from "@/components/guest/GuestBanner";
import { Sidebar } from "@/components/chat/Sidebar";
import { createConversation } from "@/lib/client/conversations";
import { useVisibleViewport } from "@/lib/client/visible-viewport";

const headerButton =
  "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)]";

/**
 * The app around the chat and the settings: the dark sidebar on a laptop, a drawer behind a menu button on a phone,
 * and a header with the page's title. `pageTitle` is a fixed title (settings); the chat sets its own through
 * ChatTitleContext. `desktopHeader` shows the header on a laptop too (the chat).
 */
export function AppShell({
  children,
  pageTitle,
  desktopHeader = false,
}: {
  children: React.ReactNode;
  pageTitle?: string;
  desktopHeader?: boolean;
}) {
  const tutor = useTutorName();
  const router = useRouter();
  useVisibleViewport();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeSidebar = useCallback(() => setSidebarOpen(false), []);
  const [title, setTitle] = useState<string | null>(null);
  const [actions, setActions] = useState<React.ReactNode | null>(null);
  const shown = pageTitle ?? title ?? tutor;
  // A page with a fixed title has its own heading; the header only repeats it on a phone.
  const Title = pageTitle ? "p" : "h1";

  async function handleNewConversation() {
    const conversation = await createConversation();
    if (conversation) router.push(`/chat/${conversation.id}`);
  }

  return (
    // The visible part of the page (visible-viewport.ts): above the phone's own keyboard, and less MathLive's keyboard,
    // which lies over the page. Without it, dvh: 100vh is taller than what is visible on a phone.
    <div className="fixed inset-x-0 top-[var(--synlig-topp,0px)] flex h-[calc(var(--synlig-hoyde,100dvh)-var(--matte-tastatur,0px))] overflow-hidden bg-[var(--paper)]">
      {/* Laptop: the sidebar is always there. */}
      <div className="hidden md:block">
        <Sidebar />
      </div>

      {/* Phone: the sidebar is a drawer. */}
      {sidebarOpen && (
        <MobileDrawer label="Samtaler" onClose={closeSidebar} returnFocus={menuButton}>
          <Sidebar onClose={closeSidebar} />
        </MobileDrawer>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`app-topp flex items-center gap-1 border-b border-[var(--border)] bg-[var(--header-bg)] p-1 md:gap-4 md:px-6 md:py-2.5 ${
            desktopHeader ? "" : "md:hidden"
          }`}
        >
          <button
            ref={menuButton}
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Åpne menyen med samtaler"
            aria-expanded={sidebarOpen}
            className={`${headerButton} md:hidden`}
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          <Title className="min-w-0 flex-1 truncate text-center text-base font-semibold md:min-h-11 md:content-center md:text-left md:text-[1.0625rem]">
            {shown}
          </Title>
          {/* Room for the conversation's own buttons, e.g. «Send bilde fra mobilen». */}
          {actions && <div className="hidden shrink-0 items-center gap-2 md:flex">{actions}</div>}
          <button type="button" onClick={handleNewConversation} aria-label="Ny samtale" className={`${headerButton} md:hidden`}>
            <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M12 5v14M5 12h14" />
            </svg>
          </button>
        </header>

        <GuestBanner />

        <ChatTitleContext.Provider value={setTitle}>
          <ChatHeaderActionsContext.Provider value={setActions}>{children}</ChatHeaderActionsContext.Provider>
        </ChatTitleContext.Provider>
      </div>
    </div>
  );
}
