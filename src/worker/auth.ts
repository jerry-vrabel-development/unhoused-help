import {
  LOGIN_TOKEN_TTL_MS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  CODE_TRIES_PER_EMAIL,
  clearedSessionCookie,
  codeHash,
  isTokenShaped,
  randomCode,
  randomToken,
  readCode,
  readCookie,
  sessionCookie,
  sha256Hex,
  signInEmail,
} from "../core/auth.js";
import { isEmail, normalizeEmail } from "../core/email.js";

/** Who is signed in to a profile. memberId is null for the owner. */
export interface Session {
  profileId: string;
  memberId: string | null;
}

export interface ProfileOwner {
  id: string;
  slug: string;
  ownerEmail: string;
}

export const LIMITS = {
  linkPerEmailPerHour: 5,
  linkPerIpPerHour: 20,
  signInPerIpPerHour: 30,
} as const;
const HOUR = 60 * 60 * 1000;

export async function loadOwner(db: D1Database, slug: string): Promise<ProfileOwner | null> {
  const row = await db
    .prepare("SELECT id, slug, owner_email FROM profiles WHERE slug = ?")
    .bind(slug)
    .first<{ id: string; slug: string; owner_email: string }>();
  return row === null ? null : { id: row.id, slug: row.slug, ownerEmail: row.owner_email };
}

/** Fixed-window limiter. Returns false when the caller is over the limit. */
export async function allow(
  db: D1Database,
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT window_start, count FROM rate_limits WHERE key = ?")
    .bind(key)
    .first<{ window_start: number; count: number }>();
  if (row === null || now - row.window_start >= windowMs) {
    await db
      .prepare(
        "INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1) ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = 1",
      )
      .bind(key, now)
      .run();
    return true;
  }
  if (row.count >= limit) return false;
  await db.prepare("UPDATE rate_limits SET count = count + 1 WHERE key = ?").bind(key).run();
  return true;
}

/**
 * The visitor's IP, as Cloudflare reports it. Used only for rate limits, and stored only as a hash.
 * "unknown" happens only off Cloudflare (local tests), where all requests share one bucket.
 */
export function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "unknown";
}

export type LinkRequestResult =
  | { kind: "sent" } // also returned when the email doesn't match: never reveal ownership
  | { kind: "invalid" }
  | { kind: "limited" }
  | { kind: "dev-link"; link: string; code: string };

/** The id of an approved (active) support team member with this email, or null. */
export async function activeMemberId(
  db: D1Database,
  profileId: string,
  email: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT id FROM members WHERE profile_id = ? AND email = ? AND status = 'active'")
    .bind(profileId, normalizeEmail(email))
    .first<{ id: string }>();
  return row?.id ?? null;
}

/**
 * Asks for a sign-in link. Only the profile owner and approved support team
 * members get one, but the answer looks the same either way.
 */
export async function requestLink(opts: {
  db: D1Database;
  owner: ProfileOwner;
  rawEmail: unknown;
  ip: string;
  pageAddress: string;
  signInUrl: string;
  send: ((email: { to: string; subject: string; text: string }) => Promise<void>) | null;
  now: number;
}): Promise<LinkRequestResult> {
  const { db, owner, ip, now } = opts;
  // Trim first: phone keyboards often add a space after autocomplete.
  if (typeof opts.rawEmail !== "string") return { kind: "invalid" };
  const email = normalizeEmail(opts.rawEmail);
  if (!isEmail(email)) return { kind: "invalid" };

  const ipKey = `link-ip:${await sha256Hex(ip)}`;
  const emailKey = `link-email:${await sha256Hex(email)}`;
  if (!(await allow(db, ipKey, LIMITS.linkPerIpPerHour, HOUR, now))) return { kind: "limited" };
  if (!(await allow(db, emailKey, LIMITS.linkPerEmailPerHour, HOUR, now)))
    return { kind: "limited" };

  if (
    email !== normalizeEmail(owner.ownerEmail) &&
    (await activeMemberId(db, owner.id, email)) === null
  ) {
    return { kind: "sent" };
  }

  await db.prepare("DELETE FROM login_tokens WHERE expires_at < ?").bind(now).run();
  const token = randomToken();
  const code = randomCode();
  await db
    .prepare(
      "INSERT INTO login_tokens (token_hash, profile_id, email, expires_at, code_hash) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(
      await sha256Hex(token),
      owner.id,
      email,
      now + LOGIN_TOKEN_TTL_MS,
      await codeHash(owner.id, email, code),
    )
    .run();
  const link = `${opts.signInUrl}?token=${token}`;

  if (opts.send === null) return { kind: "dev-link", link, code };
  try {
    await opts.send(signInEmail(email, opts.pageAddress, link, code));
  } catch {
    // Never log the address or the link. The person can simply ask again.
    console.error("sign-in email failed to send");
  }
  return { kind: "sent" };
}

export type ConsumeResult =
  | { kind: "ok"; cookie: string; memberId: string | null }
  | { kind: "expired" }
  | { kind: "limited" };

/**
 * Trades a one-time link token for a session. The email must still be the
 * owner's, or an active member's (someone removed after asking gets nothing).
 */
export async function consumeToken(opts: {
  db: D1Database;
  owner: ProfileOwner;
  rawToken: unknown;
  ip: string;
  now: number;
}): Promise<ConsumeResult> {
  const { db, owner, now } = opts;
  if (
    !(await allow(
      db,
      `signin-ip:${await sha256Hex(opts.ip)}`,
      LIMITS.signInPerIpPerHour,
      HOUR,
      now,
    ))
  ) {
    return { kind: "limited" };
  }
  if (!isTokenShaped(opts.rawToken)) return { kind: "expired" };
  const hash = await sha256Hex(opts.rawToken);
  // Spend and check in one statement, so a token can't be used twice. Deleting it (rather
  // than marking it used) means the email address isn't kept once the link has done its job.
  const used = await db
    .prepare(
      "DELETE FROM login_tokens WHERE token_hash = ? AND profile_id = ? AND used_at IS NULL AND expires_at > ? RETURNING email",
    )
    .bind(hash, owner.id, now)
    .first<{ email: string }>();
  if (used === null) return { kind: "expired" };
  return startSession(db, owner, used.email, now);
}

/**
 * Trades the 6-digit code from a sign-in email, with the email it went to, for a session.
 * Codes are short, so wrong tries are limited per email as well as per connection.
 */
export async function consumeCode(opts: {
  db: D1Database;
  owner: ProfileOwner;
  rawEmail: unknown;
  rawCode: unknown;
  ip: string;
  now: number;
}): Promise<ConsumeResult> {
  const { db, owner, now } = opts;
  if (
    !(await allow(
      db,
      `signin-ip:${await sha256Hex(opts.ip)}`,
      LIMITS.signInPerIpPerHour,
      HOUR,
      now,
    ))
  ) {
    return { kind: "limited" };
  }
  const code = readCode(opts.rawCode);
  if (typeof opts.rawEmail !== "string" || code === null) return { kind: "expired" };
  const email = normalizeEmail(opts.rawEmail);
  if (!isEmail(email)) return { kind: "expired" };
  // Checked before looking, so guesses past the limit learn nothing.
  if (
    !(await allow(
      db,
      `code-email:${await sha256Hex(`${owner.id}:${email}`)}`,
      CODE_TRIES_PER_EMAIL,
      LOGIN_TOKEN_TTL_MS,
      now,
    ))
  ) {
    return { kind: "limited" };
  }
  const used = await db
    .prepare(
      "DELETE FROM login_tokens WHERE code_hash = ? AND profile_id = ? AND used_at IS NULL AND expires_at > ? RETURNING email",
    )
    .bind(await codeHash(owner.id, email, code), owner.id, now)
    .first<{ email: string }>();
  if (used === null) return { kind: "expired" };
  return startSession(db, owner, used.email, now);
}

/** The email must still be the owner's, or an active member's. */
async function startSession(
  db: D1Database,
  owner: ProfileOwner,
  email: string,
  now: number,
): Promise<ConsumeResult> {
  let memberId: string | null = null;
  if (email !== normalizeEmail(owner.ownerEmail)) {
    memberId = await activeMemberId(db, owner.id, email);
    if (memberId === null) return { kind: "expired" };
  }

  const session = randomToken();
  await db
    .prepare(
      "INSERT INTO sessions (token_hash, profile_id, member_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(await sha256Hex(session), owner.id, memberId, now, now + SESSION_TTL_MS)
    .run();
  return { kind: "ok", cookie: sessionCookie(session), memberId };
}

export async function getSession(
  db: D1Database,
  request: Request,
  profileId: string,
  now: number,
): Promise<Session | null> {
  const token = readCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  if (!isTokenShaped(token)) return null;
  const row = await db
    .prepare(
      "SELECT profile_id, member_id FROM sessions WHERE token_hash = ? AND profile_id = ? AND expires_at > ?",
    )
    .bind(await sha256Hex(token), profileId, now)
    .first<{ profile_id: string; member_id: string | null }>();
  return row === null ? null : { profileId: row.profile_id, memberId: row.member_id };
}

/**
 * Signs out. With everywhere, ends every session of the same person on this profile (the
 * owner's, or that one member's), for a lost or borrowed phone.
 */
export async function endSession(
  db: D1Database,
  request: Request,
  everywhere = false,
): Promise<string> {
  const token = readCookie(request.headers.get("Cookie"), SESSION_COOKIE);
  if (isTokenShaped(token)) {
    const hash = await sha256Hex(token);
    const row = everywhere
      ? await db
          .prepare("SELECT profile_id, member_id FROM sessions WHERE token_hash = ?")
          .bind(hash)
          .first<{ profile_id: string; member_id: string | null }>()
      : null;
    if (row === null) {
      await db.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(hash).run();
    } else if (row.member_id === null) {
      await db
        .prepare("DELETE FROM sessions WHERE profile_id = ? AND member_id IS NULL")
        .bind(row.profile_id)
        .run();
    } else {
      await db.prepare("DELETE FROM sessions WHERE member_id = ?").bind(row.member_id).run();
    }
  }
  return clearedSessionCookie();
}

/**
 * Form posts must come from this site (CSRF protection). Browsers attach
 * Sec-Fetch-Site, which a page can't forge: "same-origin" for our own forms,
 * "cross-site" for anyone else's. Older browsers without it fall back to Origin.
 */
export function sameOrigin(request: Request): boolean {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site !== null) return site === "same-origin";
  const origin = request.headers.get("Origin");
  return origin !== null && origin === new URL(request.url).origin;
}
