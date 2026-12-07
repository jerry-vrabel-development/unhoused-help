/**
 * Daily cleanup, run by a Cron Trigger (see wrangler.jsonc). Keeps personal data no
 * longer than it's needed:
 * - sign-in links: gone once used (see consumeToken) or expired
 * - sessions: gone once expired
 * - rate-limit counters (hashed IPs and emails): gone after two days, longer than any window
 * - join requests nobody answered: gone after 30 days, with the name, email and note
 * - invites nobody used: gone once they expire
 *
 * Team posts and private messages are deliberately NOT cleaned up by age: they're the team's
 * history and are kept as long as the page exists (deleted with it, see yourdata.ts). The
 * privacy page promises this, and a test pins it.
 */

const DAY = 24 * 60 * 60 * 1000;

/**
 * How long the nightly cleanup keeps things. Rate-limit counters hold hashed IPs and emails, so they
 * go after 2 days (longer than any limit's window). Join requests nobody answered go after 30 days.
 */
export const CLEANUP = {
  rateLimitKeepMs: 2 * DAY,
  pendingJoinKeepMs: 30 * DAY,
} as const;

export interface CleanupCounts {
  sessions: number;
  rateLimits: number;
  loginTokens: number;
  joinRequests: number;
  invites: number;
}

/**
 * Runs daily (the Cron Trigger in wrangler.jsonc). Deletes expired sessions, used or expired sign-in
 * links, old rate-limit counters, unanswered join requests and expired invites. Personal data isn't
 * kept longer than it's useful.
 */
export async function cleanup(db: D1Database, now: number): Promise<CleanupCounts> {
  const [sessions, rateLimits, loginTokens, joinRequests, invites] = await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    db
      .prepare("DELETE FROM rate_limits WHERE window_start < ?")
      .bind(now - CLEANUP.rateLimitKeepMs),
    db.prepare("DELETE FROM login_tokens WHERE expires_at <= ? OR used_at IS NOT NULL").bind(now),
    db
      .prepare("DELETE FROM members WHERE status = 'pending' AND created_at < ?")
      .bind(now - CLEANUP.pendingJoinKeepMs),
    db.prepare("DELETE FROM invites WHERE expires_at <= ?").bind(now),
  ]);
  const n = (r: D1Result | undefined) => r?.meta.changes ?? 0;
  return {
    sessions: n(sessions),
    rateLimits: n(rateLimits),
    loginTokens: n(loginTokens),
    joinRequests: n(joinRequests),
    invites: n(invites),
  };
}
