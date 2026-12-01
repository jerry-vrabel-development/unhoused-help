import { describe, expect, it } from "vitest";
import { LINK_RULES, isLinkKind, validateLink } from "../src/core/links.js";

describe("validateLink", () => {
  it.each([
    ["venmo", "https://venmo.com/u/someone"],
    ["venmo", "https://account.venmo.com/u/someone"],
    ["stripe", "https://buy.stripe.com/test_abc123"],
    ["gofundme", "https://www.gofundme.com/f/help-jerry-and-bash"],
    ["gofundme", "https://gf.me/u/abc"],
    ["cashapp", "https://cash.app/$someone"],
    ["resume", "https://example.org/resume.pdf"],
    ["portfolio", "https://github.com/jerry-vrabel-development"],
  ])("accepts %s %s", (kind, url) => {
    expect(validateLink(kind, url)).toMatchObject({ ok: true });
  });

  it.each([
    ["venmo", "https://venmo.com.evil.example/u/x", /venmo\.com/],
    ["stripe", "https://stripe.com.example/pay", /buy\.stripe\.com/],
    ["gofundme", "https://gofundme.co/f/x", /gofundme/],
    ["resume", "http://example.org/resume.pdf", /https/],
    ["resume", "javascript:alert(1)", /https/],
    ["resume", "https://user:pw@example.org", /username or password/],
    ["resume", "not a url", /web address/],
    ["resume", "   ", /Add a link/],
    ["resume", 42, /Add a link/],
    ["paypal", "https://paypal.me/x", /Unknown link type/],
  ])("rejects %s %s", (kind, url, reason) => {
    const result = validateLink(kind, url);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(reason);
  });

  it("names the service properly in the message", () => {
    const r = validateLink("cashapp", "https://cash.example/x");
    expect(r.ok ? "" : r.reason).toBe("A Cash App link must be on cash.app.");
  });

  it("normalizes and trims the URL", () => {
    expect(validateLink("venmo", "  https://VENMO.com/u/x ")).toEqual({
      ok: true,
      url: "https://venmo.com/u/x",
    });
  });

  it("every payment kind is pinned to specific hosts", () => {
    for (const [kind, rule] of Object.entries(LINK_RULES)) {
      if (rule.payment) expect(rule.hosts, kind).not.toBeNull();
    }
  });

  it("isLinkKind ignores inherited object keys", () => {
    expect(isLinkKind("toString")).toBe(false);
    expect(isLinkKind("venmo")).toBe(true);
  });
});
