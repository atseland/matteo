"use client";

import "@/lib/client/zod-config";
import { useTutorName } from "@/lib/client/tutor-name";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport } from "ai";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { ReturnedGapContext, type ReturnedGap } from "@/components/board/BoardContext";
import { BoardLayout, InlineBoards } from "@/components/board/BoardLayout";
import { ChatInput, type ChatInputHandle } from "@/components/chat/ChatInput";
import { ChatHeaderActionsContext, ChatTitleContext } from "@/components/chat/chat-title";
import { highlightOnPage, PointedContext, PointingContext } from "@/components/chat/pointing";
import { DemoLimitNotice } from "@/components/chat/DemoLimit";
import { EmptyState } from "@/components/chat/EmptyState";
import { MessageList } from "@/components/chat/MessageList";
import { PhotoPreviewProvider } from "@/components/chat/PhotoPreview";
import { SendFromPhoneButton, SendFromPhoneDialog } from "@/components/chat/phone/SendFromPhone";
import { useGuestDays } from "@/components/guest/GuestContext";
import { ErrorMessage } from "@/components/ui/ErrorMessage";
import { historyCount } from "@/components/tavla/caption";
import { TavlaChatContext, type TavlaChat } from "@/components/tavla/chat";
import { TavlaBoard } from "@/components/tavla/TavlaBoard";
import { TavlaCaption } from "@/components/tavla/TavlaCaption";
import type { PointSelection } from "@/components/canvas/pointing";
import { TavlaLayout } from "@/components/tavla/TavlaLayout";
import { awaitsApproval } from "@/components/tavla/useReadingReview";
import { answersGapBehindStop, gapBehindStop, openGaps, readGapAnswer, type OpenGap } from "@/lib/board/gap-reading";
import { answerPreview, gapPrompt } from "@/components/canvas/gap-preview";
import { boardIsEmpty, fetchBoard, usePlayer } from "@/components/tavla/usePlayer";
import { bringGapIntoView } from "@/components/tavla/gap-in-view";
import type { BoardHistory } from "@/lib/board/server/history";
import { AI_NOT_CONNECTED, ALREADY_SENT, DEMO_USED_UP, type ChatUIMessage, type LoadedConversation } from "@/lib/chat-types";
import {
  loadOlderMessages,
  mergeNewest,
  notifyConversationsChanged,
  parseChatError,
  toUIMessage,
} from "@/lib/client/conversations";
import { useAnsweredGap } from "@/lib/client/answered-gap";
import { clearHeld, followResend, saveHeld, type HeldQuestion } from "@/lib/client/held-question";
import { createSerial } from "@/lib/client/serial";
import { useDemoLimit } from "@/lib/client/use-demo-limit";
import type { StoredMessage } from "@/lib/repo/conversations";
import { MARKER, PRACTICE_LABELS, type Pointer, type PracticeChoice } from "@/lib/ui-types";
import type { WaitStatus } from "@/lib/wait-steps";

/** How often an open conversation looks for messages from the student's other device (the phone's photo). */
const SYNC_MS = 10_000;
/** How often it looks while it waits: for an answer written elsewhere, a stopped one being saved, or a phone's photo. */
const WAIT_MS = 2_500;
/** A fetch of the conversation that hangs is given up, so the ones waiting behind it can run. */
const LOAD_TIMEOUT_MS = 15_000;
/** Give up waiting for a stopped answer to be saved after this. */
const SETTLE_MS = 20_000;

type Loaded = LoadedConversation<ChatUIMessage> & { boardHistory?: BoardHistory | null };

/** How long opening a conversation waits for its board; after that the chat opens and the board comes when it comes. */
const BOARD_WAIT_MS = 1_500;

async function loadConversation(id: string, withBoard = false): Promise<Loaded | "not_found" | null> {
  const res = await fetch(`/api/conversations/${id}/messages`, {
    cache: "no-store",
    signal: AbortSignal.timeout(LOAD_TIMEOUT_MS),
  }).catch(() => null);
  if (!res) return null;
  if (!res.ok) return res.status === 404 ? "not_found" : null;
  const body: LoadedConversation<StoredMessage> = await res.json();
  // With the board v2 (and only then), the board usually comes with the conversation, so the page is laid out once,
  // with the board in it; it holds the conversation up for at most a moment (the player fetches it itself otherwise).
  const boardHistory = withBoard && body.board ? await fetchBoard(id, BOARD_WAIT_MS) : null;
  return { ...body, messages: body.messages.map(toUIMessage), boardHistory };
}

/** What the student sees of a list of messages, to tell whether a fetched copy differs from the one on screen. */
const shownKey = (messages: ChatUIMessage[]) =>
  messages
    .map((m) => `${m.role}:${m.parts.map((p) => (p.type === "text" ? p.text : p.type)).join("|")}`)
    .join("\n");

/** Whether the answer has words of its own, not only a graph or a video placed in it. */
const hasProse = (m: ChatUIMessage | undefined) =>
  Boolean(m?.parts.some((p) => p.type === "text" && p.text.replace(MARKER, "").trim()));

/** The server turned the request down (an HTTP error), so the message was not saved. Stream errors come later. */
/**
 * The board version a message on its way answers (what the student had seen when they wrote or answered), moved to the
 * page's mark only when the server has taken the message.
 */
function answeredMark(set: (version: number) => void) {
  let seen: number | null = null;
  return {
    sending(version: number) {
      seen = version;
    },
    taken() {
      if (seen !== null) set(seen);
      seen = null;
    },
    turnedDown() {
      seen = null;
    },
  };
}

const isRejection = (error: Error) => typeof (error as { statusCode?: unknown }).statusCode === "number";

export default function ChatConversationPage() {
  const { id } = useParams<{ id: string }>();
  const [initial, setInitial] = useState<(Loaded & { id: string }) | null>(null);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadConversation(id, true).then((loaded) => {
      if (cancelled) return;
      if (!loaded || loaded === "not_found") return setNotFound(true);
      setInitial({ ...loaded, id });
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  if (notFound) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <p className="text-[var(--text-secondary)]">Fant ikke samtalen.</p>
        <Link href="/chat" className="text-sm text-[var(--accent)] hover:underline">
          Gå til samtalene dine
        </Link>
      </div>
    );
  }

  if (!initial || initial.id !== id) {
    return (
      <div className="flex flex-1 items-center justify-center">
        <p className="text-[var(--text-tertiary)]">Laster samtale...</p>
      </div>
    );
  }

  // The previews of photos stand outside the conversation's layouts: an open one outlives a pane being hidden or redrawn.
  return (
    <PhotoPreviewProvider key={id}>
      <Conversation conversationId={id} initial={initial} />
    </PhotoPreviewProvider>
  );
}

/** `restoring`: the photo of a kept question, while the server is asked whether it still has it. */
type PendingImage = { previewUrl: string; imageId: string | null; uploading: boolean; restoring?: boolean };

/**
 * The message as it goes to the server. A pointer at the board goes as a reference (board, line, part, graph spot):
 * the server reads what is there from the stored board, so the content shown here stays out of the request.
 */
function wireMessage(message: ChatUIMessage | undefined) {
  if (!message) return message;
  return {
    ...message,
    // «Peker på …» is only for showing: the server writes its own from the stored board.
    parts: message.parts.filter((part) => part.type !== "data-peking").map((part) => {
      if (part.type !== "data-pointer" || part.data.target !== "board") return part;
      const { latex, ...reference } = part.data;
      void latex;
      return { ...part, data: reference };
    }),
  };
}

function Conversation({ conversationId, initial }: { conversationId: string; initial: Loaded }) {
  const tutor = useTutorName();
  const guestDays = useGuestDays();
  // A question the demo kept stays stored until the server has taken it (src/lib/client/held-question.ts).
  const [resend] = useState(() => followResend(conversationId));
  // The board version the student had seen when they last wrote or answered on the board, once the server took it:
  // buttons up to it are answered (the tutor's next answer may write no step, and they would stand there still). While
  // a message is on its way it waits in `answerMark`; turned down, the buttons it would have answered are open again.
  const [answeredAt, setAnsweredAt] = useState(0);
  const [answerMark] = useState(() => answeredMark(setAnsweredAt));
  const transport = useMemo(
    () =>
      new DefaultChatTransport<ChatUIMessage>({
        api: "/api/chat",
        // A successful response means the server has saved the message.
        fetch: async (input, init) => {
          const res = await fetch(input, init);
          if (res.ok) {
            resend.taken();
            answerMark.taken();
          }
          return res;
        },
        // History lives in the database, so only the newest message is sent. "Send på nytt" sends none: the server
        // answers the student's last stored message.
        prepareSendMessagesRequest: ({ messages, trigger }) => ({
          body:
            trigger === "regenerate-message"
              ? { conversationId, retry: true }
              : { conversationId, message: wireMessage(messages.at(-1)) },
        }),
      }),
    [conversationId, resend, answerMark]
  );

  const inputRef = useRef<ChatInputHandle>(null);
  // What the last send held, to give it back to the student if the server turns it down.
  // A question from the board (`board`) left the input alone, so the input is left alone when it comes back too; an
  // answer from a gap on the board (`gap`) goes back into that gap.
  const lastSend = useRef<{
    text: string;
    imageId: string | null;
    pointer: Pointer | null;
    board?: boolean;
    gap?: Omit<ReturnedGap, "nonce">;
    /** An answer in a gap on the board v2: turned down, it stays in the gap and the reason is said on the board. */
    canvasGap?: boolean;
    /** «Prøv en lignende»: kept as the press itself when the demo is used up, never as text to send. */
    practice?: HeldQuestion["practice"];
  } | null>(null);
  // The board v2 (TAVLE_V2=1, told by the server with the conversation): the player shows its steps in pace.
  const boardV2 = Boolean(initial.board);
  const [boardHistory] = useState(initial.boardHistory);
  const [pageSteps] = useState(initial.steps);
  const player = usePlayer(conversationId, boardV2, boardHistory, pageSteps);
  const [chosen, setChosen] = useState<{ version: number; option: string } | null>(null);
  const [gapNotice, setGapNotice] = useState<string | null>(null);
  // One place to answer: an open gap on the board v2 is answered from the chat input, which carries a chip for it
  // (answered-gap.ts: the gap a draft was started for, never the next one on its own). What the input holds, as CAS
  // syntax, fills the gap's box as the student types.
  const gaps = useMemo(() => (boardV2 ? openGaps(player.snap.view) : []), [boardV2, player.snap.view]);
  const { inputGap, draft, setDraft, choose: chooseGap, dismiss: dismissGap } = useAnsweredGap(gaps);
  const gapNames = useMemo(() => player.snap.view.legend.map((l) => l.name), [player.snap.view]);
  const gapNameSet = useMemo(() => new Set(gapNames.map((n) => n.replace(/'$/, ""))), [gapNames]);
  // At a «Neste» stop with the tutor's next gap waiting behind it (the chat may have asked for it already): a whole
  // equation for that gap, typed before pressing «Neste», is graded there, as an answer in its box would be.
  const stopGap = useMemo(
    () => (boardV2 && player.snap.paused ? gapBehindStop(player.snap.view, player.snap.pending) : null),
    [boardV2, player.snap.paused, player.snap.view, player.snap.pending]
  );
  const readsAsAnswer = useCallback(
    (typed: string) => (inputGap ? readGapAnswer(inputGap.source, typed, { names: gapNameSet, lhs: inputGap.lhs, variables: new Set(inputGap.variables) }) !== null : false),
    [inputGap, gapNameSet]
  );
  // Free pointing on the board v2: what the student points at, sent with the next question.
  const [boardPoint, setBoardPoint] = useState<PointSelection | null>(null);
  const [pointReset, setPointReset] = useState(0);
  const [returnedGap, setReturnedGap] = useState<ReturnedGap | null>(null);
  const [progress, setProgress] = useState<WaitStatus | null>(null);
  // What the student points at in an answer (a formula, a point on a graph), sent with the next question.
  const [pointer, setPointer] = useState<Pointer | null>(null);
  const [image, setImage] = useState<PendingImage | null>(null);
  // Counts the photos put on or taken off, so a late answer about an earlier one is dropped.
  const attachment = useRef(0);
  const imageRef = useRef(image);
  useEffect(() => {
    imageRef.current = image;
  });
  const attach = useCallback((next: PendingImage | null) => {
    attachment.current++;
    setImage(next);
  }, []);

  const returnGap = (gap: Omit<ReturnedGap, "nonce">) =>
    setReturnedGap((current) => ({ ...gap, nonce: (current?.nonce ?? 0) + 1 }));

  const { messages, setMessages, sendMessage, regenerate, stop, status, error, clearError } = useChat<ChatUIMessage>({
    id: conversationId,
    messages: initial.messages,
    transport,
    onFinish: () => {
      lastSend.current = null;
      notifyConversationsChanged();
    },
    onData: (part) => {
      // The tutor's pek: light up what it points at. Transient, so it isn't kept in the message.
      if (part.type === "data-pek") highlightOnPage(part.data);
      if (part.type === "data-status") setProgress(part.data);
      if (part.type === "data-tavle") player.receive(part.data);
      if (part.type === "data-tavlepek") player.light(part.data);
      if (part.type === "data-vurdert") {
        const graded = part.data;
        // The task answered right at a «Neste» stop: the server took away what waited behind it, so it is never
        // drawn. Anything else lets it through now, as an answer does (sendGapAnswer held it until this came).
        if (graded?.dropped) player.drop();
        else player.hurry();
        // The student's «Svar i luka» says how code graded it (✓ «riktig», or «stemmer ikke ennå»).
        if (graded)
          setMessages((all) => {
            const at = all.findLastIndex((m) => m.role === "user" && m.parts.some((p) => p.type === "data-luke"));
            if (at < 0) return all;
            const marked = { ...all[at], parts: all[at].parts.map((p) => (p.type === "data-luke" ? { ...p, data: graded } : p)) };
            return [...all.slice(0, at), marked, ...all.slice(at + 1)];
          });
      }
    },
    onError: (err) => {
      const sent = lastSend.current;
      lastSend.current = null;
      answerMark.turnedDown();
      if (!isRejection(err)) {
        resend.unanswered();
        return;
      }
      const { code, demo } = parseChatError(err);
      // The photo is already there, so the message arrived the first time.
      if (code === ALREADY_SENT) resend.taken();
      resend.turnedDown();
      if (code === DEMO_USED_UP && demo) {
        // The question isn't lost: it is shown as not sent, and kept for when the demo has answers again.
        const question: HeldQuestion | null = sent
          ? {
              text: sent.text,
              imageId: sent.imageId ?? undefined,
              pointer: sent.pointer ?? undefined,
              ...(sent.practice ? { practice: sent.practice } : {}),
              limit: demo,
            }
          : null;
        let stored = true;
        if (question) {
          setMessages((current) => (current.at(-1)?.role === "user" ? current.slice(0, -1) : current));
          stored = saveHeld(conversationId, question, { guestDays });
          resend.keptAgain();
        }
        demoLimit.reached(demo, question, stored);
        if (sent?.gap) returnGap(sent.gap);
        notifyConversationsChanged();
        return;
      }
      if (!sent) return;
      // A pressed answer button that wasn't taken can be pressed again.
      setChosen(null);
      if (sent.canvasGap) {
        // The answer goes back into the chat input; why it wasn't taken is said on the board, calmly.
        setMessages((current) => (current.at(-1)?.role === "user" ? current.slice(0, -1) : current));
        setGapNotice(parseChatError(err).message);
        if (sent.text) inputRef.current?.restore(sent.text);
        return;
      }
      // Not saved: take the message out of the conversation and put it back in the input, to shorten or send later.
      setMessages((current) => (current.at(-1)?.role === "user" ? current.slice(0, -1) : current));
      if (sent.board) {
        // The student's draft in the input stays; what the board question pointed at is pointed at again, and an
        // answer typed in a gap goes back into it.
        if (sent.pointer) setPointer(sent.pointer);
        if (sent.gap) returnGap(sent.gap);
        return;
      }
      inputRef.current?.restore(sent.text);
      if (sent.imageId) attach({ previewUrl: `/api/images/${sent.imageId}`, imageId: sent.imageId, uploading: false });
      if (sent.pointer) setPointer(sent.pointer);
    },
  });
  const [uploadError, setUploadError] = useState<string | null>(null);

  /** A question that was kept goes back where it was written, with its photo and what it pointed at. */
  const giveBack = useCallback(async (question: HeldQuestion) => {
    // A kept «Prøv en lignende» comes back as the offer's own button (still on the latest answer), so pressing it again
    // makes the practice task: its label never goes into the input as a question.
    if (question.practice) return clearHeld(conversationId);
    resend.givenBack();
    inputRef.current?.restore(question.text);
    if (question.pointer) setPointer(question.pointer);
    if (!question.imageId) return;
    if (imageRef.current) return setUploadError("Bildet fra det usendte spørsmålet ble ikke lagt ved, siden du har valgt et annet.");
    const src = `/api/images/${question.imageId}`;
    // Sending waits until the photo is known to be there, so the question doesn't leave without it.
    attach({ previewUrl: src, imageId: null, uploading: true, restoring: true });
    const asked = attachment.current;
    // A photo that was never sent is cleaned up after a day or so.
    const there = await fetch(src, { method: "HEAD" }).then((res) => res.ok, () => true);
    if (attachment.current !== asked) return;
    if (there) return attach({ previewUrl: src, imageId: question.imageId, uploading: false });
    attach(null);
    setUploadError("Bildet er ikke lagret lenger. Legg det ved på nytt.");
  }, [attach, resend, setUploadError, conversationId]);
  const demoLimit = useDemoLimit(conversationId, giveBack);
  const [aiConnected, setAiConnected] = useState<boolean | null>(null);

  // The answer is written on the server even when this page wasn't there to receive it (a reload, the other device).
  const [serverAnswering, setServerAnswering] = useState(initial.answering);
  // The student stopped an answer, and the server is saving what was written.
  const [settling, setSettling] = useState(false);

  const setHeaderTitle = useContext(ChatTitleContext);
  const [title, setTitle] = useState(initial.title);
  useEffect(() => setHeaderTitle(title), [title, setHeaderTitle]);
  useEffect(() => () => setHeaderTitle(null), [setHeaderTitle]);

  useEffect(() => {
    // Only a successful answer can say "not connected"; on errors, let the chat request decide.
    fetch("/api/ai")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setAiConnected(Boolean(data.selected)))
      .catch(() => {});
  }, []);

  const chatError = error ? parseChatError(error) : null;
  const rejected = error ? isRejection(error) : false;
  const needsConnection = aiConnected === false || chatError?.code === AI_NOT_CONNECTED;
  const isBusy = status === "streaming" || status === "submitted";

  // «Send bilde fra mobilen»: from the header (on a laptop) and from the empty conversation's tip.
  const [phoneOpen, setPhoneOpen] = useState(false);
  const openPhone = useCallback(() => setPhoneOpen(true), []);
  const closePhone = useCallback(() => setPhoneOpen(false), []);
  const setHeaderActions = useContext(ChatHeaderActionsContext);
  useEffect(() => {
    setHeaderActions(<SendFromPhoneButton onClick={openPhone} />);
    return () => setHeaderActions(null);
  }, [setHeaderActions, openPhone]);

  // Older messages than the newest page are fetched on request.
  const [hasOlder, setHasOlder] = useState(initial.hasMore);
  const [loadingOlderState, setLoadingOlderState] = useState(false);
  const [olderError, setOlderError] = useState(false);
  const loadingOlder = useRef(false);

  // Read by the sync, which must never overwrite an answer that is streaming in.
  const busyRef = useRef(isBusy);
  const messagesRef = useRef(messages);
  useEffect(() => {
    busyRef.current = isBusy;
    messagesRef.current = messages;
  });

  const refreshBoard = useRef(player.refresh);
  const learnSteps = useRef(player.learn);
  useEffect(() => {
    refreshBoard.current = player.refresh;
    learnSteps.current = player.learn;
  });

  /** Fetch the conversation and show what changed elsewhere: the other device, or an answer saved on the server. */
  const [serial] = useState(createSerial);
  const refresh = useCallback(async () => {
    if (busyRef.current) return;
    const before = messagesRef.current;
    const loaded = await loadConversation(conversationId);
    if (!loaded || loaded === "not_found" || busyRef.current) return;
    // The conversation changed on screen while this was fetched (a send, older messages): the copy may be behind.
    if (messagesRef.current !== before) return;
    setServerAnswering(loaded.answering);
    if (!loaded.answering) setSettling(false);
    setTitle(loaded.title);
    // What the board steps of these messages said: their sentences' colours, once their answers are saved.
    if (loaded.board) learnSteps.current(loaded.steps);
    // A stopped answer is on screen before it is saved; keep it until the saved copy is there.
    // Polling fetches only the newest page; older pages the student has loaded stay, merged by message id.
    const merged = mergeNewest(messagesRef.current, loaded.messages);
    const aheadOfServer = loaded.answering && merged.messages.length < messagesRef.current.length;
    if (!aheadOfServer && shownKey(merged.messages) !== shownKey(messagesRef.current)) {
      setMessages(merged.messages);
      if (!merged.keptOlder) setHasOlder(loaded.hasMore);
      notifyConversationsChanged();
      // An answer written elsewhere (the other device, or while this page was away) drew on the board too.
      if (loaded.board) void refreshBoard.current();
    }
  }, [conversationId, setMessages]);
  // One fetch at a time: a slow, older answer must not replace what a newer one showed.
  const sync = useCallback(() => serial(refresh), [serial, refresh]);

  /** "Vis eldre meldinger": the page before the oldest message on screen, put in front of what is shown. */
  const showOlder = useCallback(async () => {
    const oldest = messagesRef.current[0];
    if (!oldest || loadingOlder.current) return;
    loadingOlder.current = true;
    setLoadingOlderState(true);
    const older = await loadOlderMessages(conversationId, oldest.id);
    loadingOlder.current = false;
    setLoadingOlderState(false);
    if (!older) return setOlderError(true);
    setOlderError(false);
    setHasOlder(older.hasMore);
    learnSteps.current(older.steps);
    // The list may have changed while loading; the page goes in front of whatever is first now.
    setMessages((current) => {
      const have = new Set(current.map((m) => m.id));
      return [...older.messages.filter((m) => !have.has(m.id)), ...current];
    });
  }, [conversationId, setMessages]);

  // When an answer ends here (finished, stopped or failed), take the saved copy: its title, and a stop's mark.
  const wasBusy = useRef(isBusy);
  useEffect(() => {
    if (wasBusy.current && !isBusy) {
      setProgress(null);
      void sync();
      void player.refresh();
    }
    wasBusy.current = isBusy;
  }, [isBusy, sync, player]);

  // Look again when the student comes back to the tab, and now and then while it is open.
  useEffect(() => {
    const visible = () => document.visibilityState === "visible";
    const onReturn = () => {
      if (!visible()) return;
      void sync();
      notifyConversationsChanged();
    };
    const timer = window.setInterval(
      () => visible() && void sync(),
      serverAnswering || settling || phoneOpen ? WAIT_MS : SYNC_MS
    );
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [sync, serverAnswering, settling, phoneOpen]);

  useEffect(() => {
    if (!settling) return;
    const timer = window.setTimeout(() => setSettling(false), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [settling]);

  const clearImage = useCallback(() => {
    attachment.current++;
    setImage((current) => {
      if (current) URL.revokeObjectURL(current.previewUrl);
      return null;
    });
  }, []);

  const handleImageSelect = useCallback(async (file: File) => {
    setUploadError(null);
    const previewUrl = URL.createObjectURL(file);
    attach({ previewUrl, imageId: null, uploading: true });

    const form = new FormData();
    form.append("file", file);
    const res = await fetch("/api/images", { method: "POST", body: form }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      setUploadError(body?.error ?? "Opplastingen feilet.");
      URL.revokeObjectURL(previewUrl);
      // Only clear the preview if the user hasn't picked another image meanwhile.
      setImage((current) => (current?.previewUrl === previewUrl ? null : current));
      return;
    }
    const { id } = await res.json();
    setImage((current) =>
      current?.previewUrl === previewUrl ? { ...current, imageId: id, uploading: false } : current
    );
  }, [attach, setUploadError]);

  /**
   * The board v2: an answer to a gap written in the chat input (code checks it with the CAS before the tutor answers),
   * or a pressed answer button (sent as the student's answer). The input's photo and pointer are left as they are.
   */
  const sendFromCanvas = useCallback(
    (parts: ChatUIMessage["parts"], text: string, gap: boolean, practice?: HeldQuestion["practice"], hold = false) => {
      clearError();
      setProgress(null);
      setGapNotice(null);
      // An answer in a gap holds what waits behind a «Neste» stop until the server says how it was graded
      // (data-vurdert): the task answered there drops it instead.
      if (!hold) player.hurry();
      lastSend.current = { text, imageId: null, pointer: null, board: true, canvasGap: gap, ...(practice ? { practice } : {}) };
      // A pressed answer button stays shown (pressed) until the answer comes; anything else answers the buttons.
      if (gap) answerMark.sending(player.snap.played);
      resend.sendOther();
      busyRef.current = true;
      void sendMessage({ parts });
      if (messages.length === 0) notifyConversationsChanged();
    },
    [clearError, player, resend, sendMessage, messages.length, answerMark]
  );
  // An answer to a gap from the chat input: shown as «Svar i luka: …»; turned down, it goes back into the input.
  const sendGapAnswer = useCallback(
    (gap: OpenGap, answer: string, text: string) =>
      // The board as this page shows it, and the gap's line as the answer was read into it: graded while the gap is
      // open as shown (also with the tutor's next steps stored behind «Neste»), otherwise a message to the tutor.
      sendFromCanvas(
        [
          {
            type: "data-luke",
            data: { gap: gap.gap, answer, key: gap.key, version: player.snap.played, step: player.snap.stepId, source: gap.source, lhs: gap.lhs, text },
          },
        ],
        text,
        true,
        undefined,
        true
      ),
    [sendFromCanvas, player.snap.played, player.snap.stepId]
  );
  // The maths keyboard opened on a phone: what is left of the board shows the gap the input answers.
  const keepGapInView = useCallback(
    (open: boolean) => {
      if (open && inputGap) requestAnimationFrame(() => bringGapIntoView(inputGap.gap));
    },
    [inputGap]
  );
  const handleSend = useCallback(
    (text: string, answer: string | null) => {
      // A kept question's photo is still being fetched back.
      if (image?.restoring) return;
      // With the gap's chip, what reads as an answer to it is checked there by code; anything else is a message.
      if (inputGap && answer && !image && !boardPoint && !pointer && readsAsAnswer(answer)) {
        sendGapAnswer(inputGap, answer, text);
        return;
      }
      if (!inputGap && stopGap && answer && !image && !boardPoint && !pointer && answersGapBehindStop(stopGap, answer)) {
        sendGapAnswer(stopGap, answer, text);
        return;
      }
      clearError();
      resend.send({ text, imageId: image?.imageId ?? undefined, pointer: pointer ?? undefined });
      demoLimit.clear();
      setProgress(null);
      player.hurry();
      setChosen(null);
      answerMark.sending(player.snap.played);
      setGapNotice(null);
      const parts: ChatUIMessage["parts"] = [];
      if (image?.imageId) parts.push({ type: "data-image", data: image.imageId });
      // What is pointed at on the board v2 goes as ids (the server finds it again); «Peker på …» shows in the message.
      if (boardPoint) {
        parts.push({ type: "data-pointer", data: boardPoint.pointing });
        parts.push({ type: "data-peking", data: { phrase: boardPoint.phrase, paths: boardPoint.paths } });
        setBoardPoint(null);
        setPointReset((n) => n + 1);
      } else if (pointer) parts.push({ type: "data-pointer", data: pointer });
      parts.push({ type: "text", text });
      lastSend.current = { text, imageId: image?.imageId ?? null, pointer };
      busyRef.current = true;
      void sendMessage({ parts });
      if (messages.length === 0) notifyConversationsChanged();
      clearImage();
      setPointer(null);
    },
    [image, pointer, boardPoint, messages.length, sendMessage, clearError, clearImage, resend, demoLimit, player, answerMark, inputGap, readsAsAnswer, sendGapAnswer, stopGap]
  );

  // A gap's box activated on the board: the chat input answers that gap, and takes the focus.
  const handleGapActivate = useCallback(
    (_gap: string, key: string) => {
      chooseGap(key);
      inputRef.current?.focus();
    },
    [chooseGap]
  );
  // The reading of a photo, approved as it stands or as corrected: code checks it before the tutor explains.
  const handleReadingConfirm = useCallback(
    (field: string, reading: string, lines: string[], changed: boolean) =>
      sendFromCanvas(
        [
          { type: "data-avlesning", data: { field, reading, lines } },
          { type: "text", text: changed ? "Jeg har rettet avlesningen. Nå stemmer den." : "Avlesningen stemmer." },
        ],
        "",
        true
      ),
    [sendFromCanvas]
  );
  // «Prøv en lignende» after a finished task: the offer on the latest answer, until the student takes it or says
  // «Ferdig» (remembered in this browser, so a reload doesn't offer it again).
  const offer = useMemo(() => {
    const latest = messages.at(-1);
    return latest?.role === "assistant" ? (latest.parts.find((p) => p.type === "data-ovelse")?.data ?? null) : null;
  }, [messages]);
  const doneKey = `tavla:ferdig:${conversationId}`;
  const [practiceDone, setPracticeDone] = useState<string | null>(() => {
    try {
      return typeof window === "undefined" ? null : window.localStorage.getItem(doneKey);
    } catch {
      return null;
    }
  });
  const handlePractice = useCallback(
    (choice: PracticeChoice) => {
      if (!offer) return;
      const label = PRACTICE_LABELS[choice];
      answerMark.sending(player.snap.played);
      const practice = { choice, offer: offer.id };
      sendFromCanvas([{ type: "data-oving", data: practice }, { type: "text", text: label }], label, false, practice);
    },
    [offer, sendFromCanvas, player.snap.played, answerMark]
  );
  // The answer buttons on the board are open while nothing has answered them: not after the student wrote or answered
  // past them, and (after a reload) only when they belong to the latest answer.
  const valgOpen = useMemo(() => {
    const valg = player.snap.valg;
    if (!valg) return false;
    if (chosen?.version === valg.version) return true;
    if (valg.version <= answeredAt) return false;
    const latest = messages.at(-1);
    if (latest?.role === "user") return false;
    // The answer the buttons belong to, when it is known among the messages (a live answer's id is the client's).
    const owner = player.snap.steps.get(valg.version)?.messageId;
    const at = owner ? messages.findIndex((m) => m.id === owner) : -1;
    return at < 0 || at === messages.length - 1;
  }, [player.snap.valg, player.snap.steps, chosen, answeredAt, messages]);
  const handlePracticeDone = useCallback(() => {
    if (!offer) return;
    setPracticeDone(offer.id);
    try {
      window.localStorage.setItem(doneKey, offer.id);
    } catch {
      // Without storage it is offered again after a reload.
    }
  }, [offer, doneKey]);

  const handleChoose = useCallback(
    (choice: string, version: number) => {
      setChosen({ version, option: choice });
      sendFromCanvas([{ type: "text", text: choice }], choice, false);
    },
    [sendFromCanvas]
  );

  /**
   * A question asked on the board (a quick question, a filled-in gap): only the question and what it points at. The
   * input's draft, its photo (also one still uploading) and what it points at are left as they are, unless the board
   * question points at the same thing.
   */
  const handleBoardAsk = useCallback(
    (text: string, pointedAt: Pointer, gapValue?: string) => {
      clearError();
      setProgress(null);
      const gap = gapValue !== undefined && pointedAt.target === "board" ? { board: pointedAt.board, line: pointedAt.line, value: gapValue } : undefined;
      lastSend.current = { text, imageId: null, pointer: pointedAt, board: true, gap };
      resend.sendOther();
      setReturnedGap(null);
      busyRef.current = true;
      void sendMessage({ parts: [{ type: "data-pointer", data: pointedAt }, { type: "text", text }] });
      if (messages.length === 0) notifyConversationsChanged();
      setPointer((current) => (current && JSON.stringify(current) === JSON.stringify(pointedAt) ? null : current));
    },
    [messages.length, sendMessage, clearError, resend]
  );

  const handleRetry = useCallback(() => {
    clearError();
    setProgress(null);
    player.hurry();
    busyRef.current = true;
    void regenerate();
  }, [clearError, regenerate, player]);

  /**
   * Stop the answer. Closing the request alone doesn't stop it (answers outlive a reload), so the server is told to,
   * and saves what was written, marked as stopped. Until it has, sending waits and the conversation is fetched again.
   */
  const handleStop = useCallback(() => {
    setSettling(true);
    void fetch("/api/chat/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId }),
    }).catch(() => {});
    void stop();
  }, [conversationId, stop]);

  const last = messages.at(-1);
  const prose = last?.role === "assistant" && hasProse(last);
  const waiting = isBusy
    ? !prose
      ? { progress: progress ?? undefined }
      : progress?.busy
        ? { progress, compact: true }
        : null
    : serverAnswering && !settling
      ? { label: `${tutor} skriver fortsatt på svaret` }
      : null;
  const unanswered = last?.role === "user" && !isBusy && !serverAnswering && !settling;
  const { limit, held } = demoLimit;
  // Nothing can be asked: no AI account, or today's demo answers are used up.
  const closed = needsConnection || Boolean(limit);
  const retry = unanswered && (!chatError || chatError.code === DEMO_USED_UP) && !closed ? handleRetry : undefined;
  const pointed = useMemo(() => ({ pointer, clear: () => setPointer(null) }), [pointer]);
  const tavlaChat = useMemo<TavlaChat | null>(
    () =>
      boardV2
        ? {
            latestId: messages.findLast((m) => m.role === "assistant")?.id ?? null,
            played: player.snap.played,
            steps: player.snap.steps,
            // Steps taken away because the student answered the task at the stop before them (GapAnswerUi.dropped).
            dropped: messages.flatMap((m) =>
              m.role === "user" ? m.parts.flatMap((p) => (p.type === "data-luke" && "dropped" in p.data && p.data.dropped ? [p.data.dropped] : [])) : []
            ),
          }
        : null,
    [boardV2, messages, player.snap.played, player.snap.steps]
  );
  const latestSources = useMemo(() => {
    const parts = messages.findLast((m) => m.parts.some((p) => p.type === "data-sources"))?.parts;
    return parts?.find((p) => p.type === "data-sources")?.data ?? [];
  }, [messages]);

  // The conversation's column, the same elements with either board: the last is the input.
  const column = [
    <Fragment key="conversation">
      {messages.length === 0 && !held ? (
        <EmptyState onPromptClick={(text) => handleSend(text, null)} needsConnection={needsConnection} onSendFromPhone={openPhone} guest={guestDays !== null} />
      ) : (
        <MessageList
          messages={messages}
          waiting={waiting}
          held={held}
          heldStored={demoLimit.stored}
          writing={isBusy || serverAnswering}
          older={hasOlder ? { loading: loadingOlderState, failed: olderError, onLoad: () => void showOlder() } : undefined}
          onRetry={retry}
          revealed={boardV2 ? player.snap.played : undefined}
        />
      )}
    </Fragment>,
    <Fragment key="error">
      {chatError && !(boardV2 && gapNotice) && chatError.code !== DEMO_USED_UP && (
        <div className="mx-auto w-full max-w-3xl px-4 pb-2 sm:px-6">
          <ErrorMessage
            message={chatError.message}
            action={
              chatError.code === AI_NOT_CONNECTED
                ? { label: "Koble til", href: "/settings" }
                : unanswered && !rejected
                  ? { label: "Send på nytt", onClick: handleRetry }
                  : { label: "Lukk", onClick: clearError }
            }
          />
        </div>
      )}
    </Fragment>,
    <div key="input" className="min-w-0">
        {limit && <DemoLimitNotice limit={limit} held={held} stored={demoLimit.stored} sources={latestSources} />}
        {/* Hidden, not removed: what the student has written stays in it. */}
        <div hidden={Boolean(limit)}>
          <ChatInput
            ref={inputRef}
            onSend={handleSend}
            onStop={handleStop}
            onImageSelect={handleImageSelect}
            prepareImages={boardV2}
            onImageClear={clearImage}
            onImageError={setUploadError}
            imagePreviewUrl={image?.previewUrl ?? null}
            uploading={image?.uploading ?? false}
            uploadingText={image?.restoring ? "Henter bildet fra det usendte spørsmålet …" : undefined}
            uploadError={uploadError}
            disabled={needsConnection}
            answering={(isBusy || serverAnswering) && !settling}
            sendBlocked={settling}
            pointer={pointer}
            onPointerClear={() => setPointer(null)}
            mathMode={boardV2}
            onDraftChange={setDraft}
            onMathKeyboard={keepGapInView}
            gap={
              inputGap && !closed
                ? {
                    number: inputGap.number,
                    prompt: gapPrompt(inputGap, gapNames),
                    preview: draft && readsAsAnswer(draft) ? answerPreview(draft, gapNames) : null,
                    onClear: () => dismissGap(inputGap.key),
                  }
                : null
            }
          />
        </div>
      </div>,
  ];

  return (
    <PointingContext.Provider value={closed ? null : setPointer}>
      <PointedContext.Provider value={pointed}>
      {boardV2 ? (
        <TavlaChatContext.Provider value={tavlaChat}>
          <InlineBoards messages={messages}>
          <TavlaLayout
            empty={boardIsEmpty(player.snap)}
            count={historyCount(messages)}
            more={hasOlder}
            sending={isBusy}
            awaitsReading={!closed && awaitsApproval(player.snap.view)}
            caption={
              <TavlaCaption
                messages={messages}
                waiting={waiting}
                writing={isBusy || serverAnswering}
                held={held}
                heldStored={demoLimit.stored}
                onRetry={retry}
              />
            }
            board={
              <TavlaBoard
                player={player}
                busy={isBusy || serverAnswering || settling}
                onGapActivate={closed ? null : handleGapActivate}
                gapDraft={inputGap && !closed ? { key: inputGap.key, text: draft, gap: inputGap } : null}
                onChoose={closed ? null : handleChoose}
                valgOpen={valgOpen}
                chosen={chosen}
                notice={gapNotice}
                conversationId={conversationId}
                onPoint={closed ? null : setBoardPoint}
                pointReset={pointReset}
                onReadingConfirm={closed ? null : handleReadingConfirm}
                practice={
                  // Once the board has shown the answer's last step (nothing waiting, no «Neste»).
                  offer && offer.id !== practiceDone && !closed && !settling && !player.snap.paused && player.snap.pending.length === 0
                    ? { options: offer.options, onChoose: handlePractice, onDone: handlePracticeDone }
                    : null
                }
              />
            }
          >
            {column}
          </TavlaLayout>
          </InlineBoards>
        </TavlaChatContext.Provider>
      ) : (
      /* The board (tavle), beside the conversation on a laptop and behind a switch on a phone, once there is one. */
      <ReturnedGapContext.Provider value={returnedGap}>
        <BoardLayout
          messages={messages}
          pointer={pointer}
          onPoint={closed ? null : setPointer}
          onAsk={closed || isBusy || serverAnswering || settling ? null : handleBoardAsk}
          busy={isBusy || serverAnswering}
        >
          {column}
        </BoardLayout>
      </ReturnedGapContext.Provider>
      )}

      {/* A modal: its place in the tree doesn't matter for the layout. */}
      {phoneOpen && (
        <SendFromPhoneDialog conversationId={conversationId} title={title} messages={messages} onClose={closePhone} />
      )}
      </PointedContext.Provider>
    </PointingContext.Provider>
  );
}
