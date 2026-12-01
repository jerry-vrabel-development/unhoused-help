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
