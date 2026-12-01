import { readFileSync, readdirSync } from "node:fs";
import { Miniflare } from "miniflare";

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
 * A real local D1 (workerd's SQLite) with the migration applied, plus the demo
 * seed unless `seed` is false. Each call is a fresh, isolated database.
 */
export async function makeDb(
  seed = true,
): Promise<{ db: D1Database; dispose: () => Promise<void> }> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response(null) } }",
    d1Databases: ["DB"],
  });
  const db = await mf.getD1Database("DB");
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
  // Miniflare declares its own D1Database class with the same shape as the one in
  // @cloudflare/workers-types; it is the real workerd binding either way.
  // eslint-disable-next-line @typescript-eslint/no-unsafe-class-instance-assignment
  return { db, dispose: () => mf.dispose() };
}
