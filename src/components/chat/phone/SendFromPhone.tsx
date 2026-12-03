"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { useGuestDays } from "@/components/guest/GuestContext";
import { authClient } from "@/lib/auth-client";
import type { ChatUIMessage } from "@/lib/chat-types";
import { hasNewPhoto, photoIds } from "@/lib/client/phone-photo";
import { returnFocus } from "@/lib/client/focus";
import { cameraUrl } from "@/lib/phone-link";
import { PhoneIcon } from "./icons";
import { QrCode } from "./QrCode";

const pill =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-4 text-[0.9375rem] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-secondary)] disabled:opacity-60";
const primary =
  "inline-flex min-h-11 items-center justify-center rounded-full bg-[var(--accent)] px-5 font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)]";

const HEADER_BUTTON_ID = "send-from-phone";

/** In the chat's header on a laptop. */
export function SendFromPhoneButton({ onClick }: { onClick: () => void }) {
  return (
    <button id={HEADER_BUTTON_ID} type="button" onClick={onClick} aria-haspopup="dialog" className={pill}>
      <PhoneIcon size={18} />
      Send bilde fra mobilen
    </button>
  );
}

type Props = {
  conversationId: string;
  title: string;
  /** The conversation as it is on screen: a photo from the phone shows up here. */
  messages: ChatUIMessage[];
  onClose: () => void;
};

/**
 * How to send a photo from the phone into this conversation: a QR code with the conversation's own address (the phone
 * logs in as usual; the code is no key), and a way without a camera. Render it only while it is open.
 */
export function SendFromPhoneDialog({ conversationId, title, messages, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const guest = useGuestDays() !== null;
  const [known] = useState(() => new Set(photoIds(messages)));
  const arrived = hasNewPhoto(known, messages);

  // A modal <dialog>: focus moves in, the page behind is inert, and focus goes back where it was on close.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const trigger = document.activeElement as HTMLElement | null;
    dialog.showModal();
    return () => {
      dialog.close();
      returnFocus(trigger, () => document.getElementById(HEADER_BUTTON_ID));
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={headingId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // The browser may close it without a cancel event we can stop. A late event from an earlier close is ignored.
      onClose={(e) => {
        if (!e.currentTarget.open) onClose();
      }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[48.75rem] overflow-y-auto rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text-primary)] shadow-[0_24px_64px_rgba(23,33,28,0.28)] backdrop:bg-[#17211c]/40"
    >
      <div className="flex flex-col gap-6 p-5 sm:px-8 sm:pb-6 sm:pt-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 id={headingId} className="text-[1.625rem] font-semibold leading-tight tracking-tight">
              Send bilde fra mobilen
            </h2>
            <p className="max-w-[52ch] text-[1.0625rem] text-[var(--text-secondary)]">
              {guest
                ? "Som gjest finnes samtalen bare i denne nettleseren, så mobilen får ikke åpnet den."
                : "Ta bilde av utregningen din på papiret. Bildet kommer rett inn i samtalen du har åpen her."}
            </p>
          </div>
          <button type="button" onClick={onClose} className={`${pill} shrink-0`}>
            <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
            Lukk
          </button>
        </div>

        {guest ? (
          <div className="flex flex-col items-start gap-4">
            <p className="max-w-[60ch]">
              Med en gratis konto kan du logge inn på mobilen og sende bilder rett inn i samtalen på laptopen. Har du
              bildet på denne maskinen, kan du legge det ved med + ved skrivefeltet.
            </p>
            <Link href="/signup" className={primary}>
              Lag en konto
            </Link>
          </div>
        ) : (
          <PhoneSteps conversationId={conversationId} title={title} />
        )}

        {!guest && (
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
            <div role="status" className="flex items-center gap-3">
              {arrived ? <ArrivedIcon /> : <Spinner />}
              <span>
                {arrived ? (
                  <>
                    <strong>Bildet er kommet.</strong> Det ligger i samtalen.
                  </>
                ) : (
                  <>
                    <strong>Venter på mobilen …</strong> Koden åpner bare denne samtalen, og du må være logget inn.
                  </>
                )}
              </span>
            </div>
            {arrived && (
              <button type="button" onClick={onClose} className={primary}>
                Se samtalen
              </button>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}

type Mail = { state: "idle" | "sending" } | { state: "sent" | "failed"; message: string };

/** The QR code, the three steps, and the way without a camera. */
function PhoneSteps({ conversationId, title }: { conversationId: string; title: string }) {
  const { data } = authClient.useSession();
  const [mail, setMail] = useState<Mail>({ state: "idle" });
  // Rendered only after a click, so the page's own address is there to read.
  const { origin, host } = window.location;

  async function sendLink() {
    setMail({ state: "sending" });
    const res = await fetch(`/api/conversations/${conversationId}/phone-link`, { method: "POST" }).catch(() => null);
    const body = await res?.json().catch(() => null);
    setMail(
      res?.ok
        ? { state: "sent", message: `Sendt til ${body.sentTo}. Åpne e-posten på mobilen.` }
        : { state: "failed", message: body?.error ?? "Vi fikk ikke sendt e-posten. Prøv igjen." }
    );
  }

  return (
    <div className="flex flex-wrap items-start justify-center gap-8">
      <div className="shrink-0 rounded-2xl border border-[var(--border)] bg-white p-4">
        <QrCode value={cameraUrl(origin, conversationId)} label="QR-kode som åpner denne samtalen på mobilen" />
      </div>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-5">
        <ol className="flex flex-col gap-3 text-[1.0625rem]">
          {[
            "Åpne kameraet på mobilen og pek det mot koden.",
            "Ta bilde av utregningen.",
            "Bildet dukker opp her etter noen sekunder.",
          ].map((step, i) => (
            <li key={step} className="flex gap-3">
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[var(--accent-light)] text-[0.9375rem] font-semibold text-[var(--accent-text)]"
              >
                {i + 1}
              </span>
              <span>
                <span className="sr-only">Steg {i + 1}: </span>
                {step}
              </span>
            </li>
          ))}
        </ol>

        <div className="flex flex-col items-start gap-2.5 rounded-2xl bg-[var(--surface-secondary)] px-5 py-4 text-[0.9375rem]">
          <h3 className="font-semibold">Uten kamera?</h3>
          <p className="[overflow-wrap:anywhere]">
            Åpne <strong>{host}</strong> på mobilen, logg inn og velg samtalen «{title}».
          </p>
          {data?.user.emailVerified && (
            <>
              <button type="button" onClick={sendLink} disabled={mail.state === "sending"} className={pill}>
                {mail.state === "sending" ? "Sender …" : "Send lenken til e-posten min"}
              </button>
              {/* Always there, so what happened is read out. */}
              <p role="status" className={mail.state === "failed" ? "text-[var(--error)]" : undefined}>
                {mail.state === "sent" || mail.state === "failed" ? mail.message : ""}
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Spinner() {
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" className="shrink-0 animate-spin">
      <circle cx="12" cy="12" r="9.5" fill="none" stroke="var(--accent-light)" strokeWidth="3" />
      <path d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5" fill="none" stroke="var(--accent)" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function ArrivedIcon() {
  return (
    <svg aria-hidden="true" width="24" height="24" viewBox="0 0 22 22" className="shrink-0">
      <circle cx="11" cy="11" r="11" fill="var(--accent)" />
      <path d="M6.5 11.5l3 3 6-6.5" fill="none" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
