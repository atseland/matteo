/**
 * «[Tavla nå]»: the board as compact text for the tutor's next model turn, one line per field, in the terms the tutor
 * writes (Giac lines, addresses with quoted terms). It says what code found (✓, «holder ikke», the ring code set) and
 * which gaps are open, and never a gap's fasit.
 */
import { isPendingSheet } from "../sheet";
import { addressLine, lineId } from "../terms";
import type { MarkView } from "../content";
import { activeSubstitution, drawnSource, isLineField, MISSING_LABEL, rolesOf, type BoardSecrets, type BoardState, type FieldState, type LineState, type Substitution } from "./state";

export const BOARD_TAG = "[Tavla nå]";

const CHECK: Record<string, string> = { ok: " ✓ (holder, CAS)", feil: " — holder ikke (CAS)", uavklart: " (CAS kunne ikke avgjøre)" };

/**
 * What code's substitution found, and the move it leads to. Only the active one (made last) leads to a limit gap: a gap
 * for an earlier one is refused.
 */
function substitutionText(s: Substitution, active: boolean): string {
  const into = `innsetting av x = ${s.at} i ${s.expr}, regnet av koden`;
  const lim = active ? `, og spør til slutt etter limit(${s.expr},x,${s.at})=□ i en luke` : " (en eldre innsetting: en luke for grenseverdien gjelder den siste)";
  switch (s.case) {
    case "0/0":
      return `${into}: 0/0 er ubestemt. Faktoriser og forkort i en ny utregning${lim}`;
    case "∞/∞":
      return `${into}: ∞/∞ er ubestemt. Del teller og nevner på høyeste potens av x i en ny utregning${lim}`;
    case "a/0":
      return `${into}: a/0 med a ≠ 0, ingen endelig grenseverdi; loddrett asymptote x = ${s.at}`;
    case "uendelig":
      return `${into}: ingen endelig grenseverdi`;
    case "uavgjort":
      return `${into}: innsetting gir ${s.value ?? "en verdi"}, men koden har ikke avgjort at grenseverdien er det (grensene fra hver side er ulike eller ukjente). Vis grenseverdien fra hver side med graf eller tabell`;
    case "tall":
      return `${into}: grenseverdien er ${s.value}, og den står alt på tavla`;
  }
}

function lineText(field: string, l: LineState, n: number, secrets: BoardSecrets, state: BoardState): string {
  const body = l.source ?? `tex: ${l.tex ?? ""}`;
  const tried = l.attempt ? `; elevens siste svar ${l.attempt.source} ${l.attempt.check === "feil" ? "holder ikke (CAS)" : "(CAS kunne ikke avgjøre)"}` : "";
  const final = l.gap && secrets.gaps[l.gap]?.final ? ", oppgavens svar" : "";
  const gap = l.gap ? ` (luke ${l.gap}${final}, ${secrets.gaps[l.gap]?.answered ? "besvart" : "åpen"}${tried})` : "";
  const role = l.role === "regel" ? " (regel)" : l.role === "gitt" ? " (gitt)" : "";
  // The student is shown no verdict on this line, but the CAS refutes it: the tutor is told the truth.
  const check = l.refuted ? " — holder ikke (CAS), men eleven ser ingen dom" : l.check ? (CHECK[l.check] ?? "") : "";
  const missing = !l.missing
    ? ""
    : l.missing.filled
      ? ` [boksen ${l.missing.path} er fylt ut med det som manglet: ${l.missing.filled}]`
      : ` [${MISSING_LABEL[l.missing.kind]} (boksen ${l.missing.path})]`;
  if (l.subst) {
    const active = activeSubstitution(state);
    const isActive = active?.field === field && active.expr === l.subst.expr && active.at === l.subst.at;
    return `${lineId(field, n)}: ${body} (${substitutionText(l.subst, isActive)})`;
  }
  return `${lineId(field, n)}: ${body}${role}${check}${gap}${missing}${l.fordi ? ` [fordi: ${l.fordi}]` : ""}`;
}

/** A path as the tutor would address it: a term is quoted in its line (`e.2[2*x*e^x]`). */
function addressOf(path: string, state: BoardState): string {
  const parts = path.split(".");
  const field = state.fields.find((f) => f.id === parts[0]);
  if (!field || !isLineField(field) || parts.length < 3) return path;
  const n = Number(parts[1]);
  const line = field.lines[n - 1];
  if (!line?.source) return path;
  const id = lineId(field.id, n);
  const addressed = addressLine(id, drawnSource(line)!, { roles: rolesOf(state), dels: line.dels, gap: Boolean(line.gap || line.missing) });
  const term = addressed.ok ? addressed.line.terms.find((t) => t.path === path) : undefined;
  return term ? `${id}[${term.giac}]` : path;
}

function markText(m: MarkView, state: BoardState): string {
  const text = "text" in m && m.text ? ` «${m.text}»` : "";
  if (m.kind === "pil") return `pil ${m.id}: ${addressOf(m.from, state)} → ${addressOf(m.to, state)}${text}`;
  const by = m.kind !== "lapp" && m.byCode ? " (satt av koden)" : "";
  return `${m.kind} ${m.id}: ${addressOf(m.target, state)}${text}${by}`;
}

function fieldText(f: FieldState, secrets: BoardSecrets, state: BoardState): string[] {
  switch (f.kind) {
    case "utregning":
    case "elevarbeid": {
      // The student hasn't said the reading is right: the lines are not the student's work yet, for the tutor or anyone.
      if (isPendingSheet(f)) return [`${f.id}: elevarbeid fra bildet (${f.column}): venter på at eleven godkjenner avlesningen. Du ser linjene når eleven har godkjent dem; til da kan du ikke peke på, merke eller fjerne arket.`];
      const head =
        f.kind === "elevarbeid"
          ? `${f.id}: elevarbeid (${f.column}, ${f.source === "bilde" ? `fra bildet, ${f.confirmed ? "eleven har bekreftet avlesningen" : "avlesningen er ikke bekreftet"}` : "fra teksten"})`
          : `${f.id}: utregning (${f.column})`;
      return [head, ...f.lines.map((l, i) => `  ${lineText(f.id, l, i + 1, secrets, state)}`)];
    }
    case "graf": {
      const params = f.parameters.map((p) => `${p.id} = ${p.value}`).join(", ");
      const objects = f.objects.map((o) => {
        const v = o.view;
        switch (v.kind) {
          case "kurve":
            return `${v.id}(x) = ${v.giac}`;
          case "punkt":
            return `punkt ${v.id} (${fmt(v.x)}; ${fmt(v.y)})${v.on ? ` på ${v.on}` : ""}`;
          case "hull":
            return `hull ${v.id} i ${v.curve} ved x = ${fmt(v.x)}`;
          case "linje":
          case "tangent":
            return `${v.kind} ${v.id} gjennom (${fmt(v.through[0])}; ${fmt(v.through[1])})${v.slope === null ? " (loddrett)" : `, stigning ${fmt(v.slope)}`}`;
          case "segment":
          case "vektor":
            return `${v.kind} ${v.id} fra (${fmt(v.from[0])}; ${fmt(v.from[1])}) til (${fmt(v.to[0])}; ${fmt(v.to[1])})`;
          case "område":
            return `område ${v.id} under ${v.curve} fra ${fmt(v.from)} til ${fmt(v.to)}${v.against ? ` mot ${v.against}` : ""}`;
          case "intervall":
            return `intervall ${v.id} fra ${fmt(v.from)} til ${fmt(v.to)}`;
          case "asymptote":
            return `asymptote ${v.id}: ${v.x !== undefined ? `x = ${fmt(v.x)}` : `y = ${fmt(v.y ?? 0)}`}`;
          case "verdi":
            return `verdi ${v.id}`;
        }
      });
      return [`${f.id}: graf (${f.column}), x fra ${fmt(f.x[0])} til ${fmt(f.x[1])}${params ? `; parametre ${params}` : ""}`, ...objects.map((o) => `  ${o}`)];
    }
    case "ferdig": {
      const v = f.view;
      switch (v.kind) {
        case "oppgave":
          return [`${v.id}: oppgave «${v.text.slice(0, 200)}»`];
        case "tabell":
          return [`${v.id}: tabell (${v.column}), ${v.rows.length} rader, kolonner ${v.header.slice(1).length}`];
        case "fortegnslinje":
          return [`${v.id}: fortegnslinje (${v.column}), ${v.rows.length} rader`];
        case "tallinje":
          return [`${v.id}: tallinje (${v.column}), ${v.points.length} punkter, ${v.intervals.length} intervaller`];
        case "notat":
          return [`${v.id}: notat «${v.text}»${v.at ? ` ved ${v.at}` : ""}`];
      }
    }
  }
}

const fmt = (v: number) => String(Number(v.toPrecision(4))).replace(".", ",");

/** The board for the tutor: «[Tavla nå]» with one line per field, the roles and the marks. */
export function describeBoard(state: BoardState, secrets: BoardSecrets): string {
  if (!state.fields.length) return `${BOARD_TAG} Tavla er tom.`;
  const lines = [`${BOARD_TAG} (versjon ${state.version})`];
  for (const f of state.fields) lines.push(...fieldText(f, secrets, state).map((l) => (l.startsWith("  ") ? l : `- ${l}`)));
  if (state.roles.length) {
    lines.push(`Roller: ${state.roles.map((r) => `${r.name} = ${r.expr}${r.added ? " (lagt til av koden)" : ""}${r.held ? " (skjult for eleven til luka er besvart)" : ""}`).join(", ")}`);
  }
  if (state.marks.length) lines.push(`Merker: ${state.marks.map((m) => markText(m, state)).join("; ")}`);
  return lines.join("\n");
}
