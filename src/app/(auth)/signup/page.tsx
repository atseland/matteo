import { connection } from "next/server";
import { demoEnabled } from "@/lib/ai/demo";
import { emailVerificationRequired } from "@/lib/auth";
import { guestMaxAgeDays, guestsEnabled } from "@/lib/guest/config";
import { SignupForm } from "./SignupForm";

export const metadata = { title: "Registrer deg · Matteo" };

export default async function SignupPage() {
  // Whether the demo tutor is on is the server's setting at request time, not at build time.
  await connection();
  return (
    <SignupForm
      demo={demoEnabled()}
      verifyEmail={emailVerificationRequired()}
      guestDays={guestsEnabled() ? guestMaxAgeDays() : null}
    />
  );
}
