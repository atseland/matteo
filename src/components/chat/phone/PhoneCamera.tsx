"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Wordmark } from "@/components/brand/Logo";
import { clearAllHeld } from "@/lib/client/held-question";
import { authClient } from "@/lib/auth-client";
import { MAX_MESSAGE_LENGTH } from "@/lib/chat-types";
import { saveDraft, sendPhoto, takeDraft, uploadImage } from "@/lib/client/phone-photo";
import { useTutorName } from "@/lib/client/tutor-name";
import { prepareImage } from "@/lib/client/prepare-image";
import { ALLOWED_IMAGE_TYPES, validateImageFile } from "@/lib/images";
import { isConversationId, loginForCameraPath } from "@/lib/phone-link";

const primary =
  "flex min-h-[3.25rem] w-full items-center justify-center gap-2.5 rounded-full bg-[var(--accent)] px-5 text-[1.0625rem] font-semibold text-[var(--on-accent)] hover:bg-[var(--accent-hover)] disabled:opacity-60";
const secondary =
  "flex min-h-12 w-full items-center justify-center rounded-full border border-[var(--border-hover)] bg-[var(--surface)] px-4 text-center font-medium text-[var(--text-primary)] disabled:opacity-60";
const textLink = "flex min-h-11 items-center justify-center text-center text-[0.9375rem] font-medium text-[var(--accent)] underline underline-offset-2";

type Found =
  | { state: "loading" }
  /** `board`: the board v2 is on, and its photo flow shrinks the photo here first. */
  | { state: "ready"; title: string; board: boolean }
  | { state: "missing" }
  | { state: "failed"; message: string };

type Photo = { file: File; url: string; imageId: string | null };

/**
 * The phone's page for one conversation (/chat/<id>?kamera=1, from the laptop's QR code or the mailed link): take a
 * photo of the work, check it, and send it into the conversation. The answer shows up on the laptop.
 */
export function PhoneCamera({ conversationId }: { conversationId: string }) {
  const router = useRouter();
  const tutor = useTutorName();
  const [found, setFound] = useState<Found>(() =>
    isConversationId(conversationId) ? { state: "loading" } : { state: "missing" }
  );
  const [attempt, setAttempt] = useState(0);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Said after logging in again in the middle of a send.
  const [notice, setNotice] = useState<string | null>(null);
  // Counts the photos, so a late word about an earlier answer isn't shown with a new one.
  const turn = useRef(0);

  const logIn = useCallback(() => router.replace(loginForCameraPath(conversationId)), [router, conversationId]);

  useEffect(() => {
    if (!isConversationId(conversationId)) return;
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/conversations/${conversationId}/messages?limit=1`, { cache: "no-store" }).catch(
        () => null
      );
      const body = await res?.json().catch(() => null);
      if (cancelled) return;
      // A session that ran out: the page loaded because its cookie is still there.
      if (res?.status === 401) return logIn();
      if (res?.status === 404) return setFound({ state: "missing" });
      if (!res?.ok || !body) {
        return setFound({ state: "failed", message: res?.status === 403 && body?.error ? body.error : "Får ikke kontakt. Sjekk nettet og prøv igjen." });
      }
      setFound({ state: "ready", title: body.title, board: Boolean(body.board) });
      const draft = takeDraft(conversationId);
      if (draft === null) return;
      setQuestion(draft);
      setNotice(
        draft
          ? "Du ble logget ut før bildet ble sendt. Spørsmålet ditt er tatt vare på, men du må velge bildet på nytt."
          : "Du ble logget ut før bildet ble sendt. Velg bildet på nytt."
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [conversationId, attempt, logIn]);

  const previewUrl = photo?.url;
  useEffect(() => {
    if (!previewUrl) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  // The buttons the student used go away between the steps, so focus moves to the new step's heading.
  const heading = useRef<HTMLHeadingElement>(null);
  const step = found.state !== "ready" ? found.state : sent ? "sent" : photo ? "preview" : "start";
  const previousStep = useRef(step);
  useEffect(() => {
    if (previousStep.current !== step && previousStep.current !== "loading") heading.current?.focus();
    previousStep.current = step;
  }, [step]);

  async function choose(chosen: File) {
    const board = found.state === "ready" && found.board;
    const file = board ? await prepareImage(chosen) : chosen;
    const invalid = validateImageFile(file, { heic: board });
    if (invalid) return setError(invalid.message);
    turn.current += 1;
    setError(null);
    setNotice(null);
    setSent(false);
    setPhoto({ file, url: URL.createObjectURL(file), imageId: null });
  }

  async function send() {
    if (!photo || sending) return;
    setSending(true);
    setError(null);
    try {
      // Kept after the upload, so trying again doesn't upload the photo twice.
      let imageId = photo.imageId;
      if (!imageId) {
        const uploaded = await uploadImage(photo.file);
        if ("error" in uploaded) {
          if (uploaded.status === 401) return logInAndReturn();
          return setError(uploaded.error);
        }
        imageId = uploaded.id;
        setPhoto({ ...photo, imageId });
      }
      const outcome = await sendPhoto(conversationId, imageId, question.trim());
      if (!outcome.sent) {
        if (outcome.status === 401) return logInAndReturn();
        return setError(outcome.error);
      }
      const mine = turn.current;
      setSent(true);
      setPhoto(null);
      setQuestion("");
      void outcome.answer.then((problem) => {
        if (problem && turn.current === mine) setError(problem);
      });
    } finally {
      setSending(false);
    }
  }

  function logInAndReturn() {
    saveDraft(conversationId, question);
    logIn();
  }

  async function switchAccount() {
    await authClient.signOut();
    // Questions kept for later belong to the one who logs out.
    clearAllHeld();
    logIn();
  }

  const chooser = { onChoose: choose, disabled: sending };
  const wholeChat = (
    <Link href={`/chat/${conversationId}`} className={textLink}>
      Fortsett hele samtalen på mobilen
    </Link>
  );
  const title = (text: string) => (
    <h1 ref={heading} tabIndex={-1} className="text-[1.375rem] font-semibold leading-tight">
      {text}
    </h1>
  );
  const problem = error && (
    <p role="alert" className="rounded-2xl bg-[var(--error-bg)] px-4 py-3 text-[0.9375rem] text-[var(--error)]">
      {error}
    </p>
  );

  return (
    <div className="flex min-h-dvh flex-col bg-[var(--paper)]">
      <header className="flex items-center bg-[var(--sidebar-bg)] px-4 py-3.5 pt-[max(0.875rem,env(safe-area-inset-top))] text-[var(--sidebar-text)]">
        <Wordmark size="sm" onDark />
      </header>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-3.5 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {found.state === "loading" && (
          <p role="status" className="m-auto text-[var(--text-secondary)]">
            Kobler til samtalen …
          </p>
        )}

        {found.state === "missing" && (
          <>
            {title("Fant ikke samtalen")}
            <p>Du er kanskje logget inn med en annen konto enn på laptopen, eller samtalen er slettet.</p>
            <div className="flex-1" />
            {isConversationId(conversationId) && (
              <button type="button" onClick={switchAccount} className={primary}>
                Logg inn med en annen konto
              </button>
            )}
            <Link href="/chat" className={textLink}>
              Gå til samtalene dine
            </Link>
          </>
        )}

        {found.state === "failed" && (
          <>
            {title("Fikk ikke åpnet samtalen")}
            <p role="alert">{found.message}</p>
            <div className="flex-1" />
            <button
              type="button"
              onClick={() => {
                setFound({ state: "loading" });
                setAttempt((n) => n + 1);
              }}
              className={primary}
            >
              Prøv igjen
            </button>
            {wholeChat}
          </>
        )}

        {found.state === "ready" && (
          <>
            <div role="status" className="flex items-start gap-2.5 rounded-2xl bg-[var(--accent-light)] px-3.5 py-3">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 22 22" className="mt-px shrink-0">
                <circle cx="11" cy="11" r="11" fill="var(--accent)" />
                <path d="M6.5 11.5l3 3 6-6.5" fill="none" stroke="var(--on-accent)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <p className="min-w-0 text-[0.9375rem] [overflow-wrap:anywhere]">
                {sent ? "Bildet er sendt til samtalen " : "Koblet til samtalen "}
                <strong>«{found.title}»</strong>
                {sent ? "." : " på laptopen din."}
              </p>
            </div>

            {sent ? (
              <>
                {title("Sendt!")}
                <p>Se på laptopen: bildet dukker opp der, og {tutor} svarer i samtalen.</p>
                {problem}
                <div className="flex-1" />
                <FileButton {...chooser} capture className={primary}>
                  <CameraIcon />
                  Ta nytt bilde
                </FileButton>
                <FileButton {...chooser} className={secondary}>
                  Velg fra bilder
                </FileButton>
                {wholeChat}
              </>
            ) : photo ? (
              <>
                {title("Ser bildet bra ut?")}
                <div className="relative h-[min(31dvh,20rem)] min-h-48 overflow-hidden rounded-2xl border border-[var(--border-hover)] bg-[var(--surface)]">
                  <Image src={photo.url} alt="Bildet du har valgt" fill unoptimized className="object-contain" />
                </div>
                <p className="text-[0.9375rem] text-[var(--text-secondary)]">
                  Sjekk at hele utregningen er med, og at du kan lese tallene selv.
                </p>
                <form
                  id="send-photo"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                  className="flex flex-col gap-1.5"
                >
                  <label htmlFor="photo-question" className="text-[0.9375rem] font-medium">
                    Spørsmål til bildet (valgfritt)
                  </label>
                  {/* 16px or more: iOS zooms in on inputs with smaller text. */}
                  <input
                    id="photo-question"
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    readOnly={sending}
                    maxLength={MAX_MESSAGE_LENGTH}
                    enterKeyHint="send"
                    placeholder="For eksempel: Har jeg derivert riktig?"
                    className="h-12 w-full rounded-xl border border-[var(--border-hover)] bg-[var(--surface)] px-3.5 text-[max(16px,1rem)] text-[var(--text-primary)]"
                  />
                </form>
                {problem}
                <div className="flex-1" />
                <button type="submit" form="send-photo" disabled={sending} className={primary}>
                  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 19V5M6 11l6-6 6 6" />
                  </svg>
                  {sending ? "Sender …" : "Send til samtalen"}
                </button>
                <div className="grid grid-cols-2 gap-2.5">
                  <FileButton {...chooser} capture className={secondary}>
                    Ta nytt bilde
                  </FileButton>
                  <FileButton {...chooser} className={secondary}>
                    Velg fra bilder
                  </FileButton>
                </div>
                {wholeChat}
              </>
            ) : (
              <>
                {title("Ta bilde av utregningen")}
                <p className="text-[var(--text-secondary)]">
                  Legg arket i godt lys, og få med hele utregningen. Du får se bildet før det sendes.
                </p>
                {notice && (
                  <p role="status" className="rounded-2xl bg-[var(--surface-secondary)] px-4 py-3 text-[0.9375rem]">
                    {notice}
                  </p>
                )}
                {problem}
                <div className="flex-1" />
                <FileButton {...chooser} capture className={primary}>
                  <CameraIcon />
                  Ta bilde
                </FileButton>
                <FileButton {...chooser} className={secondary}>
                  Velg fra bilder
                </FileButton>
                {wholeChat}
              </>
            )}
          </>
        )}
      </main>
    </div>
  );
}

/** A button that opens the camera (`capture`) or the phone's pictures. */
function FileButton({
  capture,
  onChoose,
  disabled,
  className,
  children,
}: {
  capture?: boolean;
  onChoose: (file: File) => void;
  disabled?: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        // Naming these types also makes iOS hand over a JPEG instead of HEIC.
        accept={ALLOWED_IMAGE_TYPES.join(",")}
        capture={capture ? "environment" : undefined}
        onChange={(e) => {
          const file = e.target.files?.[0];
          // Reset, so the same file can be chosen again.
          e.target.value = "";
          if (file) onChoose(file);
        }}
        className="hidden"
      />
      <button type="button" onClick={() => input.current?.click()} disabled={disabled} className={className}>
        {children}
      </button>
    </>
  );
}

function CameraIcon() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 8.5a2 2 0 0 1 2-2h1.5L9 4.5h6l1.5 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
      <circle cx="12" cy="12.5" r="3.5" />
    </svg>
  );
}
