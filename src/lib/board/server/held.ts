/**
 * Roles held back from the student. Code completes a role's derivative itself (indre′ = 6x when the tutor binds
 * indre = 3x²) and shows it in the legend under the board; but the steps of a turn come one by one, and a later one may
 * open a gap that derivative gives away (the core of the answer, whether the gap asks for it or for the whole f′(x)).
 * So a role code added is held from the step that adds it, and stays held through the turn; while any gap is open,
 * every role code added is held. They show (are released) when a turn ends with no gap open, or when the last open gap
 * is answered or closed. Held roles are not in the legend, the chat's colours or the texts the guard reads; the tutor
 * still sees them in «[Tavla nå]».
 */
import type { Cas } from "../cas";
import { checkAnswer } from "../check";
import { rolesOf, type BoardSecrets, type BoardState } from "./state";

const openGaps = (secrets: BoardSecrets) => Object.values(secrets.gaps).filter((g) => !g.answered);

/**
 * After a step: holds every role code added that is new or changed since `before` (the board before the step), or was
 * held there, and every one while a gap is open. Never releases a role a step didn't change, unless no gap is open
 * and it was shown before.
 */
export function holdBackRoles(state: BoardState, secrets: BoardSecrets, before: BoardState["roles"]): void {
  const open = openGaps(secrets).length > 0;
  for (const r of state.roles) {
    const old = before.find((b) => b.name === r.name && b.expr === r.expr);
    if (r.added && (open || !old || old.held)) r.held = true;
    else delete r.held;
  }
}

/** Releases every role held back when no gap is open (a turn ended, or the last gap was answered); true when one was. */
export function releaseRoles(state: BoardState, secrets: BoardSecrets): boolean {
  if (openGaps(secrets).length) return false;
  let released = false;
  for (const r of state.roles) {
    if (!r.held) continue;
    delete r.held;
    released = true;
  }
  return released;
}

/** The roles code added that are (by the CAS) the answer to a gap still open: asking for one the student saw is a leak. */
export async function answeringRoles(state: BoardState, secrets: BoardSecrets, cas: Cas): Promise<Set<string>> {
  const open = openGaps(secrets).flatMap((g) => (g.fasit ? [g.fasit] : []));
  const names = new Set(rolesOf(state).map((r) => r.family));
  const out = new Set<string>();
  for (const r of state.roles) {
    if (!r.added) continue;
    for (const fasit of open) {
      if ((await checkAnswer(r.expr, fasit, cas, { names })).status === "ok") {
        out.add(r.name);
        break;
      }
    }
  }
  return out;
}

/** The names of the roles held back now. */
export const heldNames = (state: Pick<BoardState, "roles">): Set<string> => new Set(state.roles.filter((r) => r.held).map((r) => r.name));
