import { queryOne } from "@/lib/db";

/** The signed-in user's own address: whether it is confirmed, and whether the user is a guest (who has none). */
export function getOwnAddress(userId: string) {
  return queryOne<{ email: string; emailVerified: boolean; isAnonymous: boolean | null }>(
    `SELECT email, "emailVerified", "isAnonymous" FROM "user" WHERE id = $1`,
    [userId]
  );
}
