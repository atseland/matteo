/**
 * The link that opens a conversation's camera page on the phone (the QR code on the laptop, and the e-mail). It is
 * the conversation's own address with a flag, and no secret: the phone has to be logged in as the same student.
 * Shared by the client and the server, so it stays free of server-only imports.
 */

export const CAMERA_PARAM = "kamera";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isConversationId = (value: string) => UUID.test(value);

/** Whether the query string asks for the camera page. */
export function wantsCamera(params: { get(name: string): string | null }): boolean {
  return params.get(CAMERA_PARAM) === "1";
}

/** The conversation's camera page, as a path on this site. Throws for anything but a conversation id. */
export function cameraPath(conversationId: string): string {
  if (!isConversationId(conversationId)) throw new Error("Not a conversation id");
  return `/chat/${conversationId}?${CAMERA_PARAM}=1`;
}

/** The full link, on the site's own address: only the origin of `siteUrl` is used. */
export function cameraUrl(siteUrl: string, conversationId: string): string {
  const site = new URL(siteUrl);
  if (site.protocol !== "https:" && site.protocol !== "http:") throw new Error("The site address must be http(s)");
  return new URL(cameraPath(conversationId), site.origin).href;
}

/** Log in, then come back to the camera page. */
export function loginForCameraPath(conversationId: string): string {
  return `/login?next=${encodeURIComponent(cameraPath(conversationId))}`;
}
