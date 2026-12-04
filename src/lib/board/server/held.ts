/**
 * Roles held back while a gap is open. Code completes a role's derivative itself (indre′ = 6x when the tutor binds
 * indre = 3x²) and shows it in the legend under the board; while the student answers a gap, that derivative gives away
 * the core of the answer, whether the gap asks for it or for the whole f′(x). So while any gap is open, no role code
 * added is in the legend, the chat's colours or the texts the guard reads; they show once every gap is answered or gone.
 * The tutor still sees them in «[Tavla nå]».
 */
import type { Cas } from "../cas";
import { checkAnswer } from "../check";
import { rolesOf, type BoardSecrets, type BoardState } from "./state";

const openGaps = (secrets: BoardSecrets) => Object.values(secrets.gaps).filter((g) => !g.answered);

/** Sets `held` on every role code added while a gap is open, and takes it off when none is. */
export function holdBackRoles(state: BoardState, secrets: BoardSecrets): void {
  const open = openGaps(secrets).length > 0;
  for (const r of state.roles) {
    if (r.added && open) r.held = true;
    else delete r.held;
  }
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
