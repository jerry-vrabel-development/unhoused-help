/**
 * The public address of a profile. Always https (it gets printed on cards and
 * shared), except on a local dev server, where there is no https.
 */
export function publicUrl(url: URL, slug: string): string {
  return `${publicOrigin(url)}/${slug}`;
}

/**
 * A local dev server. Only here does sign-in show the link on the page when email isn't set up;
 * on the real site that never happens.
 */
export function isLocalHost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

/** https://<host>, or http on a local dev server. */
export function publicOrigin(url: URL): string {
  return `${isLocalHost(url) ? url.protocol : "https:"}//${url.host}`;
}
