import { describe, expect, it } from "vitest";
import { formatDate, toDateOnly } from "../src/core/dates.js";

describe("toDateOnly", () => {
  it.each([
    ["2026-12-01", "2026-12-01"],
    ["2026-12-01T09:15:00Z", "2026-12-01"],
    ["2024-02-29", "2024-02-29"],
  ])("%s → %s", (input, out) => {
    expect(toDateOnly(input)).toBe(out);
  });
  it.each(["2026-02-30", "2026-13-01", "Dec 1", "", "t"])("rejects %s", (input) => {
    expect(toDateOnly(input)).toBeNull();
  });
});

describe("formatDate", () => {
  it.each([
    ["2026-12-01", "Dec 1, 2026"],
    ["2027-01-31", "Jan 31, 2027"],
  ])("%s → %s", (input, out) => {
    expect(formatDate(input)).toBe(out);
  });
});
