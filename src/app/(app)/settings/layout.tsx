import { AppShell } from "@/components/chat/AppShell";

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <AppShell pageTitle="Innstillinger">{children}</AppShell>;
}
