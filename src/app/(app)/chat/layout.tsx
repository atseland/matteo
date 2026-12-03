import { ChatFrame } from "@/components/chat/phone/ChatFrame";

export default function ChatLayout({ children }: { children: React.ReactNode }) {
  return <ChatFrame>{children}</ChatFrame>;
}
