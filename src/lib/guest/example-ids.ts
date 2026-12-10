/**
 * The ids in a guest example's board (data/showcase/): the export (scripts/showcase/export.ts) replaces every id the
 * recording made with a placeholder, and each guest gets new ids for them (withNewIds), so no two guests share a
 * step id and the recording's own ids never reach the repo. A placeholder is itself a valid UUID, so the board's own
 * schemas accept the fixture as it is.
 */
import { randomUUID } from "node:crypto";

/** Any UUID, wherever it stands in a string. */
export const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** The placeholders: 00000000-0000-4000-8000-000000000001 and up. */
export const PLACEHOLDER = /^00000000-0000-4000-8000-[0-9]{12}$/;

export const placeholderId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/**
 * A function that gives each placeholder a new id, the same one every time it is asked, and leaves anything else
 * alone; with it, `swap` replaces the placeholders anywhere in a JSON value (in a string too).
 */
export function newIds() {
  const ids = new Map<string, string>();
  const id = (placeholder: string) => {
    if (!PLACEHOLDER.test(placeholder)) return placeholder;
    if (!ids.has(placeholder)) ids.set(placeholder, randomUUID());
    return ids.get(placeholder)!;
  };
  const swap = <T>(value: T): T => JSON.parse(JSON.stringify(value).replace(UUID, id));
  return { id, swap };
}
