/** Sign-in building blocks that don't touch the database or the network. */

export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_COOKIE = "__Host-uh_session";

/** 32 random bytes, base64url: safe in URLs and cookies. */
export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A token as it arrives from a URL or form: base64url, the length randomToken makes. */
export function isTokenShaped(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value);
}

export function sessionCookie(token: string, maxAgeMs = SESSION_TTL_MS): string {
  return `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${String(Math.floor(maxAgeMs / 1000))}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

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
): { to: string; subject: string; text: string } {
  return {
    to,
    subject: `Your sign-in link for ${pageAddress}`,
    text: [
      `Here's your link to sign in and edit ${pageAddress}:`,
      "",
      link,
      "",
      "It works once and expires in 15 minutes.",
      "",
      "If you didn't ask for this, you can ignore this email. Nobody can sign in without the link.",
    ].join("\n"),
  };
}
