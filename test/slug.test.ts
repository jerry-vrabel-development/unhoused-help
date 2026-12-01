import { describe, expect, it } from "vitest";
import { validateSlug } from "../src/core/slug.js";

describe("validateSlug", () => {
  it.each(["jerry", "jo", "maria-g", "user2", "a".repeat(30)])("accepts %s", (slug) => {
    expect(validateSlug(slug)).toEqual({ ok: true, slug });
  });

  it("lowercases and trims", () => {
    expect(validateSlug("  Jerry ")).toEqual({ ok: true, slug: "jerry" });
  });

  it.each([
    ["j", /2 to 30/],
    ["a".repeat(31), /2 to 30/],
    ["-jerry", /hyphens/],
    ["jerry-", /hyphens/],
    ["jer--ry", /hyphens/],
    ["jer ry", /hyphens/],
    ["jérry", /hyphens/],
    ["edit", /reserved/],
    ["health", /reserved/],
  ])("rejects %s", (slug, reason) => {
    const result = validateSlug(slug);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it("rejects non-text", () => {
    expect(validateSlug(undefined)).toMatchObject({ ok: false });
  });
});
