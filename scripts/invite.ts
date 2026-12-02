/**
 * Makes a one-time invite for someone to set up their own page, and prints the link.
 *
 *   npm run invite            # on the live site
 *   npm run invite -- --local # on your local dev database (npm run dev)
 *
 * Only a hash of the link is stored, with when it was made and when it expires (14 days).
 * Nothing about who it's for. Send the link to them however you like; once they use it,
 * the page is theirs and you have no part in it.
 */
import { execFileSync } from "node:child_process";
import { randomToken, sha256Hex } from "../src/core/auth.js";
import { INVITE_TTL_MS } from "../src/worker/start.js";

const local = process.argv.includes("--local");
const now = Date.now();
const token = randomToken();
const hash = await sha256Hex(token);
// The hash is hex and the times are integers, so the statement holds nothing anyone typed.
const sql = `INSERT INTO invites (token_hash, created_at, expires_at) VALUES ('${hash}', ${String(now)}, ${String(now + INVITE_TTL_MS)})`;

execFileSync(
  "npx",
  ["wrangler", "d1", "execute", "DB", local ? "--local" : "--remote", "--command", sql],
  {
    stdio: ["ignore", "ignore", "inherit"],
  },
);

const origin = local ? "http://localhost:8787" : "https://unhoused-help.app";
const expires = new Date(now + INVITE_TTL_MS).toLocaleDateString("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});
console.log(`\nInvite link (works once, until ${expires}):\n\n  ${origin}/start?invite=${token}\n`);
