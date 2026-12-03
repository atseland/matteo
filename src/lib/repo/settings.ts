import { query, queryOne } from "@/lib/db";
import { DEFAULT_TUTOR_NAME, isTutorName, type TutorName } from "@/lib/tutor-name";

/** What the student calls the tutor; Matteo until they choose. */
export async function getTutorName(userId: string): Promise<TutorName> {
  const row = await queryOne<{ tutor_name: string }>("SELECT tutor_name FROM user_settings WHERE user_id = $1", [userId]);
  return isTutorName(row?.tutor_name) ? row.tutor_name : DEFAULT_TUTOR_NAME;
}

export async function setTutorName(userId: string, name: TutorName): Promise<void> {
  await query(
    `INSERT INTO user_settings (user_id, tutor_name) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET tutor_name = EXCLUDED.tutor_name, updated_at = now()`,
    [userId, name]
  );
}

/** Whether the student has got going on «Kom i gang» (/welcome); until then, /chat sends them there. */
export async function isWelcomed(userId: string): Promise<boolean> {
  const row = await queryOne<{ welcomed: boolean }>(
    "SELECT welcomed_at IS NOT NULL AS welcomed FROM user_settings WHERE user_id = $1",
    [userId]
  );
  return row?.welcomed ?? false;
}

/** The student chose how to start on «Kom i gang». True only the first time. */
export async function markWelcomed(userId: string): Promise<boolean> {
  const row = await queryOne<{ user_id: string }>(
    `INSERT INTO user_settings (user_id, welcomed_at) VALUES ($1, now())
     ON CONFLICT (user_id) DO UPDATE SET welcomed_at = now() WHERE user_settings.welcomed_at IS NULL
     RETURNING user_id`,
    [userId]
  );
  return row !== null;
}
