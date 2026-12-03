/**
 * Sharing one need with a friend, without JavaScript: plain sms: and mailto: links that
 * open the phone's own apps with the message filled in. Only what's already public goes
 * in the message: the name on the page, the need, and the link.
 */

/** Need ids as they appear in a share link: generated ids and seeded ones like demo-n4. */
export function isNeedId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(value);
}

export function shareMessage(displayName: string, needLabel: string, url: string): string {
  return `Can you help ${displayName}? Needed right now: ${needLabel}. ${url}`;
}

/** Opens Messages with the text filled in ("?&body=" works on both iPhone and Android). */
export function smsHref(text: string): string {
  return `sms:?&body=${encodeURIComponent(text)}`;
}

/** Opens the mail app with no recipient, so the sharer picks who. */
export function shareMailto(displayName: string, needLabel: string, text: string): string {
  return `mailto:?subject=${encodeURIComponent(`Can you help ${displayName} with: ${needLabel}?`)}&body=${encodeURIComponent(text)}`;
}
