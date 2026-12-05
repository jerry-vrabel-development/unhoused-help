/** Sign-in building blocks that don't touch the database or the network. */

/** How long a sign-in link and code work: long enough to find the email, short enough to go stale. */
export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000;
/** How long a sign-in lasts on one phone. "Sign out on all devices" ends it early. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * The `__Host-` prefix makes the browser refuse this cookie unless it's Secure, has Path=/ and
 * no Domain, so no other site or subdomain can set or overwrite it.
 */
export const SESSION_COOKIE = "__Host-uh_session";

/** 32 random bytes, base64url: safe in URLs and cookies. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Tokens and codes are stored only as this hash. Someone who reads the database gets hashes,
 * and a hash can't be used to sign in. Plain SHA-256 is enough here because tokens are 256 random
 * bits: there's nothing to guess. (Codes are short; see codeHash.)
 */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A token as it arrives from a URL or form: base64url, the length randomToken makes. */
export function isTokenShaped(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

/**
 * HttpOnly: page scripts can't read it (we ship none, but it's a backstop). Secure: https only.
 * SameSite=Lax: other sites' forms don't send it; the same-origin check on every post backs this up.
 */
export function sessionCookie(token: string, maxAgeMs = SESSION_TTL_MS): string {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${String(Math.floor(maxAgeMs / 1000))}; HttpOnly; Secure; SameSite=Lax`;
}

/** Tells the browser to delete the session cookie (signing out, leaving the team, deleting a page). */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

/** One cookie's value from a Cookie header, or null. */
export function readCookie(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** The sign-in email. Plain text: it reads fine anywhere and has nothing to render. */
export function signInEmail(
  to: string,
  pageAddress: string,
  link: string,
  code: string,
): { to: string; subject: string; text: string } {
  return {
    to,
    subject: `Your sign-in link for ${pageAddress}`,
    text: [
      `Here's your link to sign in to ${pageAddress}:`,
      "",
      link,
      "",
      `Or type this code on the sign-in page, with your email: ${formatCode(code)}`,
      "(Handy on an iPhone, where links open in Safari instead of the app.)",
      "",
      "The link and the code work once and expire in 15 minutes.",
      "",
      "If you didn't ask for this, you can ignore this email. Nobody can sign in without it.",
    ].join("\n"),
  };
}

/** Wrong codes allowed per email before it has to wait (the link still works). */
export const CODE_TRIES_PER_EMAIL = 5;

/** A uniformly random 6-digit code, as a string with leading zeros. */
export function randomCode(): string {
  const buf = new Uint32Array(1);
  // Reject the top sliver of the range so every code is equally likely.
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  for (;;) {
    crypto.getRandomValues(buf);
    const n = buf[0] ?? 0;
    if (n < limit) return String(n % 1_000_000).padStart(6, "0");
  }
}

/** "123456" → "123 456", easier to read and type. */
export function formatCode(code: string): string {
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}

/** What someone typed, as 6 digits, or null. Spaces and dashes are forgiven. */
export function readCode(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const digits = raw.replace(/[\s-]/g, "");
  return /^\d{6}$/.test(digits) ? digits : null;
}

/**
 * The stored form: a code only matches with its page and email. A 6-digit code has only a million
 * values, so this alone wouldn't stop guessing. What does: 5 wrong tries per email
 * (CODE_TRIES_PER_EMAIL), a per-connection limit across emails, and the 15-minute expiry.
 */
export function codeHash(profileId: string, email: string, code: string): Promise<string> {
  return sha256Hex(`${profileId}:${email}:${code}`);
}
