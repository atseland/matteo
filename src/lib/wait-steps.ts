/**
 * What the student reads while the tutor works on an answer: a list of steps that builds up during the turn. The chat
 * route keeps one tracker per answer and streams the list as transient data; the browser draws it
 * (src/components/chat/WaitingSteps.tsx). The steps say only what has happened or is happening. Client-safe.
 */
import type { MessageSource } from "@/lib/repo/conversations";

export type WaitStep = {
  id: string;
  label: string;
  /** done: finished; active: happening now; todo: still to come. */
  state: "done" | "active" | "todo";
  /** The page the lookup found, shown as a link beside the step. */
  source?: MessageSource;
};

export type WaitStatus = {
  steps: WaitStep[];
  /** A tool is running. Once the answer has text, the steps show only then. */
  busy: boolean;
};

type Labels = { active: string; done: string };

const LABELS = {
  pensum: { active: "Slår opp i pensum", done: "Slo opp i pensum" },
  bilde: { active: "Leser bildet", done: "Leste bildet" },
  tenker: { active: "Tenker gjennom spørsmålet", done: "" },
  cas: { active: "Regner med CAS, så svaret blir kontrollert", done: "Regnet med CAS" },
  graf: { active: "Tegner graf", done: "Tegnet graf" },
  oppgaver: { active: "Finner øvingsoppgaver", done: "Lette etter øvingsoppgaver" },
  fasit: { active: "Ser på løsningsforslaget", done: "Så på løsningsforslaget" },
  video: { active: "Finner videoen", done: "Fant videoen" },
  tavle: { active: "Skriver på tavla", done: "Skrev på tavla" },
} satisfies Record<string, Labels>;

type Kind = keyof typeof LABELS;

/** Tools the student hears about; the others are too quick to mention. */
const TOOL_STEPS: Record<string, Kind> = {
  cas: "cas",
  fagstoff: "pensum",
  begrep: "pensum",
  ovingsoppgaver: "oppgaver",
  fasit: "fasit",
  vis_graf: "graf",
  vis_video: "video",
  tavle: "tavle",
};

const WRITING = "Skriver svaret";

export function createWaitTracker(send: (status: WaitStatus) => void) {
  type Step = { kind: Kind; state: "done" | "active"; source?: MessageSource; succeeded: boolean };
  const steps: Step[] = [];
  let image = false;
  let writing = false;
  let busy = false;

  const find = (kind: Kind) => steps.find((s) => s.kind === kind);
  const drop = (kind: Kind) => {
    const at = steps.findIndex((s) => s.kind === kind);
    if (at >= 0) steps.splice(at, 1);
  };
  const begin = (kind: Kind) => {
    const step = find(kind);
    if (step) step.state = "active";
    else steps.push({ kind, state: "active", succeeded: false });
  };
  const finish = (kind: Kind) => {
    const step = find(kind);
    if (step) Object.assign(step, { state: "done", succeeded: true });
  };

  const publish = () =>
    send({
      busy,
      steps: [
        ...steps.map((s) => ({
          id: s.kind,
          label: s.state === "done" ? LABELS[s.kind].done : LABELS[s.kind].active,
          state: s.state,
          ...(s.source ? { source: s.source } : {}),
        })),
        // What the list always ends with: the answer itself.
        { id: "svar", label: WRITING, state: writing ? ("active" as const) : ("todo" as const) },
      ],
    });

  /** The model has done something: it is past reading the photo and thinking about the question. */
  const responded = () => {
    if (find("bilde")?.state === "active") finish("bilde");
    drop("tenker");
  };

  return {
    /** The answer begins: the search in the curriculum runs when there is text to search for. */
    start({ text, photo }: { text: boolean; photo: boolean }) {
      image = photo;
      begin(text ? "pensum" : photo ? "bilde" : "tenker");
      publish();
    },
    /** The search is over, with the best page it found, if any. Now the model reads and thinks. */
    retrieved(source?: MessageSource) {
      const search = find("pensum");
      if (search) {
        finish("pensum");
        search.source = source;
      }
      if (image) begin("bilde");
      else begin("tenker");
      publish();
    },
    toolStart(name: string) {
      const kind = TOOL_STEPS[name];
      responded();
      if (!kind) return publish();
      busy = true;
      writing = false;
      begin(kind);
      publish();
    },
    toolEnd(name: string, ok: boolean) {
      const kind = TOOL_STEPS[name];
      if (!kind) return;
      busy = false;
      const step = find(kind);
      // A step that only ever failed is not claimed as done.
      if (ok || step?.succeeded) finish(kind);
      else drop(kind);
      begin("tenker");
      publish();
    },
    /** The model writes to the student. Sends only when that is news. */
    writes() {
      if (writing) return;
      responded();
      writing = true;
      publish();
    },
  };
}
