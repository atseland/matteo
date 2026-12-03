/**
 * Hosts a video may be embedded from. The tutor's videos are NDLA's, played by Brightcove; this is the only host in
 * the content (`content_units.videos`). Used by both the renderer and the Content-Security-Policy `frame-src`.
 */
export const VIDEO_HOSTS = ["players.brightcove.net"] as const;

/** Whether `url` is an https URL on an allowed video host (no credentials, default port). */
export function isAllowedVideoUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === "https:" &&
    !parsed.username &&
    !parsed.password &&
    parsed.port === "" &&
    (VIDEO_HOSTS as readonly string[]).includes(parsed.hostname)
  );
}

/** The CSP `frame-src` sources for the allowed hosts. */
export const VIDEO_FRAME_SOURCES = VIDEO_HOSTS.map((host) => `https://${host}`);
