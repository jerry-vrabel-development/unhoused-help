/**
 * npm run check:profile -- seeds/<name>.local.sql
 *
 * Loads a hand-written profile file into a throwaway local database (the real
 * migrations, the real D1 engine) and reviews every row with the same safety
 * and link rules the app uses. Nothing touches production.
 */
import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import { reviewProfile } from "../src/core/review.js";
import type { Env } from "../src/worker/index.js";
import { statements } from "../test/helpers/db.js";

const file = process.argv[2];
if (file === undefined) {
  console.error("Usage: npm run check:profile -- seeds/<name>.local.sql");
  process.exit(2);
}

const proxy = await getPlatformProxy<Env>({ persist: false });
const db = proxy.env.DB;
let exitCode = 0;
try {
  const migrations = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const m of migrations) {
    for (const s of statements(readFileSync(`migrations/${m}`, "utf8"))) await db.prepare(s).run();
  }
  for (const s of statements(readFileSync(file, "utf8"))) await db.prepare(s).run();

  const profiles = (await db.prepare("SELECT * FROM profiles").all()).results;
  if (profiles.length === 0) throw new Error("No profile found in the file.");
  for (const profile of profiles) {
    const needs = (
      await db
        .prepare("SELECT * FROM needs WHERE profile_id = ? ORDER BY position")
        .bind(profile.id)
        .all()
    ).results;
    const links = (
      await db
        .prepare("SELECT * FROM links WHERE profile_id = ? ORDER BY position")
        .bind(profile.id)
        .all()
    ).results;
    const findings = reviewProfile(profile, needs, links);
    console.log(
      `\n/${String(profile.slug)}: ${String(needs.length)} needs, ${String(links.length)} links`,
    );
    if (findings.length === 0) console.log("  OK: no problems found.");
    for (const f of findings) {
      console.log(`  ${f.level === "error" ? "ERROR  " : "WARNING"} ${f.where}: ${f.message}`);
      if (f.level === "error") exitCode = 1;
    }
  }
  console.log(exitCode === 0 ? "\nReady to apply." : "\nFix the errors above before applying.");
} catch (err) {
  console.error(`\nCould not load ${file}: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = 1;
} finally {
  await proxy.dispose();
}
process.exit(exitCode);
