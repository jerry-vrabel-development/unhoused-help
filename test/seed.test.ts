import { describe, expect, it } from "vitest";
import { makeDb, statements } from "./helpers/db.js";

describe("seed helpers", () => {
  it("splits SQL into statements, skipping comments and keeping escaped quotes", () => {
    expect(statements("-- c\nSELECT 'it''s';\nSELECT 2;")).toEqual(["SELECT 'it''s'", "SELECT 2"]);
  });

  it("can build an empty database without the demo seed", async () => {
    const { db, dispose } = await makeDb(false);
    const row = await db.prepare("SELECT COUNT(*) AS n FROM profiles").first<{ n: number }>();
    expect(row?.n).toBe(0);
    await dispose();
  });
});

describe("profile template", () => {
  it("loads cleanly into a real local D1 and replaces itself when re-applied", async () => {
    const { readFileSync } = await import("node:fs");
    const { db, dispose } = await makeDb(false);
    const template = readFileSync("seeds/profile.template.sql", "utf8");
    for (const run of [1, 2]) {
      for (const stmt of statements(template)) await db.prepare(stmt).run();
      const counts = await db
        .prepare(
          "SELECT (SELECT COUNT(*) FROM profiles) AS p, (SELECT COUNT(*) FROM needs) AS n, (SELECT COUNT(*) FROM links) AS l",
        )
        .first<{ p: number; n: number; l: number }>();
      expect(counts, `run ${String(run)}`).toEqual({ p: 1, n: 2, l: 1 });
    }
    await dispose();
  });
});
