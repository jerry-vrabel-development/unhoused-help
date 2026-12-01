/**
 * The public address of a profile. Always https (it gets printed on cards and
 * shared), except on a local dev server, where there is no https.
 */
export function publicUrl(url: URL, slug: string): string {
  return `${publicOrigin(url)}/${slug}`;
}

export function isLocalHost(url: URL): boolean {
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
}

export function publicOrigin(url: URL): string {
  return `${isLocalHost(url) ? url.protocol : "https:"}//${url.host}`;
}
