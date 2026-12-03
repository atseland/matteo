/** The room stored images may take, the same for an upload and for anything else that stores one. */
import { freeDiskMb } from "@/lib/disk";
import { envInt } from "@/lib/env";
import { guestImageQuotas } from "@/lib/guest/config";
import type { ImageQuotas } from "@/lib/repo/images";

const MB = 1024 * 1024;

/** Whether the disk still has the reserve kept for the database, backups and logs; true when it can't be measured. */
export async function hasDiskReserve(): Promise<boolean> {
  const minFreeMb = envInt("IMAGE_MIN_FREE_DISK_MB", 5120);
  const freeMb = await freeDiskMb();
  return freeMb === null || freeMb >= minFreeMb;
}

/**
 * Default 4000 MB for everyone together: nightly full dumps are kept for 14 days on the same disk, so images (which are
 * in every dump) must stay small enough for the dumps and the disk reserve to fit beside them.
 */
export function imageQuotas(isGuest: boolean): ImageQuotas {
  return {
    userBytes: envInt("IMAGE_USER_QUOTA_MB", 200, { min: 1 }) * MB,
    totalBytes: envInt("IMAGE_TOTAL_QUOTA_MB", 4000, { min: 1 }) * MB,
    // Guests have their own, smaller room.
    ...(isGuest ? guestImageQuotas() : {}),
  };
}
