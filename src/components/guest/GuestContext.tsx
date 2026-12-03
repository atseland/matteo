"use client";

import { createContext, useContext } from "react";

/** For a guest: how many days the account is kept. Null for everyone else. */
const GuestContext = createContext<number | null>(null);

export function GuestProvider({ days, children }: { days: number | null; children: React.ReactNode }) {
  return <GuestContext.Provider value={days}>{children}</GuestContext.Provider>;
}

export const useGuestDays = () => useContext(GuestContext);
