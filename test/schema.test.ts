import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NEED_KINDS, isNeedKind } from "../src/core/needs.js";

const sql = readFileSync("migrations/0001_init.sql", "utf8");

describe("schema", () => {
  it("need kinds in the migration match src/core/needs.ts", () => {
    const check = /kind\s+TEXT NOT NULL CHECK \(kind IN \(([^)]*)\)\)/.exec(sql);
    expect(check).not.toBeNull();
    const kinds = (check?.[1] ?? "").split(",").map((k) => k.trim().replace(/'/g, ""));
    expect(kinds).toEqual([...NEED_KINDS]);
  });

  it("has no column for a phone, street address, schedule or coordinates", () => {
    const columns = [...sql.matchAll(/^\s{2}([a-z_]+)\s+(?:TEXT|INTEGER)/gm)].map((m) => m[1]);
    expect(columns.length).toBeGreaterThan(10);
    for (const col of columns) {
      expect(col).not.toMatch(/phone|address|street|lat|lng|lon|schedule|time$/);
    }
  });

  it("isNeedKind", () => {
    expect(isNeedKind("mail")).toBe(true);
    expect(isNeedKind("address")).toBe(false);
    expect(isNeedKind(3)).toBe(false);
  });
});
