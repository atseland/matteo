import { GuestProvider } from "@/components/guest/GuestContext";
import { guestMaxAgeDays } from "@/lib/guest/config";
import { getUser } from "@/lib/http";

/** Tells the pages behind the login whether this is a guest (for the guest banner). Each page checks the session. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getUser();
  return <GuestProvider days={user?.isAnonymous ? guestMaxAgeDays() : null}>{children}</GuestProvider>;
}
