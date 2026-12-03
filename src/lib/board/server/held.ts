/**
 * Roles held back while they are the answer to an open gap. Code completes a role's derivative itself (indre′ = 6x
 * when the tutor binds indre = 3x²) and shows it in the legend under the board; when a gap asks for that derivative,
 * the legend would give the answer away. Such a role (one code added) is left out of the legend, the chat's colours
 * and the texts the guard reads until the gap is answered or gone, and then shows. The tutor still sees it in
 * «[Tavla nå]».
 */
import type { Cas } from "../cas";
import { checkAnswer } from "../check";
import { rolesOf, type BoardSecrets, type BoardState } from "./state";

/**
 * Sets `held` on the roles code added that equal (with the CAS) the fasit of a gap still open. Fails closed: a role
 * held back stays held while its gap is open unless the CAS says it differs (a failed or undecided check keeps it).
 */
export async function holdBackRoles(state: BoardState, secrets: BoardSecrets, cas: Cas): Promise<void> {
  const open = Object.values(secrets.gaps).filter((g) => g.fasit && !g.answered).map((g) => g.fasit!);
  const roles = rolesOf(state);
  const names = new Set(roles.map((r) => r.family));
  for (const r of state.roles) {
    const was = r.held === true;
    let held = false;
    if (r.added && open.length) {
      for (const fasit of open) {
        const status = (await checkAnswer(r.expr, fasit, cas, { names })).status;
        if (status === "ok" || (was && status !== "feil")) {
          held = true;
          break;
        }
      }
    }
    if (held) r.held = true;
    else delete r.held;
  }
}

/** The names of the roles held back now. */
export const heldNames = (state: Pick<BoardState, "roles">): Set<string> => new Set(state.roles.filter((r) => r.held).map((r) => r.name));
