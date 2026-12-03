import { AppShell } from "@/components/chat/AppShell";

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return <AppShell desktopHeader>{children}</AppShell>;
}
