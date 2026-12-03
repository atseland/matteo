import { statfs } from "node:fs/promises";

/** Free space in MB on the filesystem holding `path`, or null when it can't be measured. */
export async function freeDiskMb(path = "/"): Promise<number | null> {
  try {
    const stats = await statfs(path);
    return Math.floor((stats.bavail * stats.bsize) / (1024 * 1024));
  } catch {
    return null;
  }
}
