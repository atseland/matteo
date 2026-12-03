"use client";

import { useParams, useSearchParams } from "next/navigation";
import { AppShell } from "@/components/chat/AppShell";
import { wantsCamera } from "@/lib/phone-link";
import { PhoneCamera } from "./PhoneCamera";

/** What surrounds a chat page: the app, or, for a conversation opened with the camera flag, the camera page alone. */
export function ChatFrame({ children }: { children: React.ReactNode }) {
  const { id } = useParams<{ id?: string }>();
  const camera = wantsCamera(useSearchParams());
  if (id && camera) return <PhoneCamera key={id} conversationId={id} />;
  return <AppShell desktopHeader>{children}</AppShell>;
}
