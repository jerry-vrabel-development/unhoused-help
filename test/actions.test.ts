import { describe, expect, it } from "vitest";
import {
  helpWithNeedMailto,
  offerMailto,
  shareByEmail,
  shareBySms,
  validateNeedAction,
} from "../src/core/actions.js";

describe("helpWithNeedMailto", () => {
  it("addresses the owner and names the need in subject and body", () => {
    const href = helpWithNeedMailto("hire@example.org", "Housing that takes dogs");
    const url = new URL(href);
    expect(url.protocol).toBe("mailto:");
    expect(url.pathname).toBe("hire@example.org");
    expect(url.searchParams.get("subject")).toBe("I can help: Housing that takes dogs");
    expect(url.searchParams.get("body")).toContain('I can help with "Housing that takes dogs"');
  });

  it("encodes characters that would break the link", () => {
    const href = helpWithNeedMailto("a@example.org", "Food & water?#");
    expect(href).not.toContain("&water");
    expect(new URL(href).searchParams.get("subject")).toBe("I can help: Food & water?#");
  });
});

describe("share links", () => {
  it("text message works on Android and iPhone (sms:?&body=)", () => {
    const href = shareBySms("Jerry & Bash", "https://unhoused-help.app/jerry");
    expect(href.startsWith("sms:?&body=")).toBe(true);
    expect(decodeURIComponent(href.slice("sms:?&body=".length))).toBe(
      "Here's what actually helps Jerry & Bash right now: https://unhoused-help.app/jerry",
    );
  });

  it("email has no recipient, a subject and the link", () => {
    const url = new URL(shareByEmail("Jerry & Bash", "https://unhoused-help.app/jerry"));
    expect(url.pathname).toBe("");
    expect(url.searchParams.get("subject")).toBe("How to help Jerry & Bash");
    expect(url.searchParams.get("body")).toContain("https://unhoused-help.app/jerry");
  });
});

describe("validateNeedAction", () => {
  it("no label and no link means no action", () => {
    expect(validateNeedAction(null, undefined)).toEqual({ ok: true, action: null });
    expect(validateNeedAction("  ", "")).toEqual({ ok: true, action: null });
  });

  it("needs both a label and a link", () => {
    expect(validateNeedAction("View resume", "")).toMatchObject({ ok: false, reason: /link/ });
    expect(validateNeedAction("", "https://example.org")).toMatchObject({
      ok: false,
      reason: /text/,
    });
  });

  it.each([
    ["View my resume", "https://example.org/resume.pdf"],
    ["Chip in for a hotspot", "https://buy.stripe.com/abc"],
    ["Venmo for groceries", "https://venmo.com/u/x"],
  ])("accepts %s → %s", (label, url) => {
    expect(validateNeedAction(` ${label} `, url)).toEqual({ ok: true, action: { label, url } });
  });

  it.each([
    "http://example.org",
    "javascript:alert(1)",
    "https://venmo.example.com/u/x",
    "https://stripe-pay.example/x",
    "https://paypal.me/x",
  ])("rejects %s", (url) => {
    expect(validateNeedAction("Help", url).ok).toBe(false);
  });
});

describe("offerMailto", () => {
  it("asks the owner 'Can you use this?'", () => {
    const url = new URL(offerMailto("hire@example.org"));
    expect(url.pathname).toBe("hire@example.org");
    expect(url.searchParams.get("subject")).toBe("Can you use this?");
    expect(url.searchParams.get("body")).toContain("isn't on your list");
  });
});
