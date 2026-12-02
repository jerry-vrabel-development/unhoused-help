import { readFileSync, readdirSync } from "node:fs";
import { getPlatformProxy } from "wrangler";
import type { Env } from "../../src/worker/index.js";

/** Split a .sql file into statements (our files have no semicolons inside strings except ''-escaped text). */
export function statements(sql: string): string[] {
  return sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n")
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/**
 * A real local D1 (workerd's SQLite, via Wrangler) with the migration applied, plus the demo
 * seed unless `seed` is false. Each call is a fresh, isolated database.
 */
export async function makeDb(
  seed = true,
): Promise<{ db: D1Database; photos: R2Bucket; dispose: () => Promise<void> }> {
  // Wrangler's own local runtime, configured from wrangler.jsonc; nothing persists between runs.
  const proxy = await getPlatformProxy<Env>({ persist: false });
  const db = proxy.env.DB;
  const migrations = readdirSync("migrations")
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => `migrations/${f}`);
  const files = [...migrations, ...(seed ? ["seeds/demo.sql"] : [])];
  for (const file of files) {
    for (const stmt of statements(readFileSync(file, "utf8"))) {
      await db.prepare(stmt).run();
    }
  }
  // Local R2 too, in memory, for photo tests.
  return { db, photos: proxy.env.PHOTOS as R2Bucket, dispose: () => proxy.dispose() };
}
