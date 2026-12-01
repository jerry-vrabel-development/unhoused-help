import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  isTokenShaped,
  randomToken,
  readCookie,
  sessionCookie,
  sha256Hex,
  signInEmail,
} from "../src/core/auth.js";
import { isEmail, normalizeEmail } from "../src/core/email.js";

describe("tokens", () => {
  it("are 43 base64url characters and unique", () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isTokenShaped(a)).toBe(true);
    expect(a).not.toBe(b);
  });

  it.each([null, "", "short", "a".repeat(44), `${"a".repeat(42)}!`, 42])("rejects %s", (v) => {
    expect(isTokenShaped(v)).toBe(false);
  });

  it("hashes with SHA-256", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});

describe("cookies", () => {
  it("session cookie is host-only, secure, http-only and lax", () => {
    const c = sessionCookie("tok");
    expect(c).toBe(
      `${SESSION_COOKIE}=tok; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax`,
    );
    expect(SESSION_COOKIE.startsWith("__Host-")).toBe(true);
    expect(clearedSessionCookie()).toContain("Max-Age=0");
  });

  it("reads one cookie out of a header", () => {
    expect(readCookie(`a=1; ${SESSION_COOKIE}=xyz ; b=2`, SESSION_COOKIE)).toBe("xyz");
    expect(readCookie("a=1; junk; b=2", SESSION_COOKIE)).toBeNull();
    expect(readCookie(null, SESSION_COOKIE)).toBeNull();
  });
});

describe("email helpers", () => {
  it("validates and normalizes", () => {
    expect(isEmail("jerry@unhoused-help.app")).toBe(true);
    expect(isEmail("nope")).toBe(false);
    expect(isEmail(`${"a".repeat(250)}@x.co`)).toBe(false);
    expect(normalizeEmail("  Jerry@Example.ORG ")).toBe("jerry@example.org");
  });

  it("the sign-in email has the link, the page and the expiry", () => {
    const m = signInEmail(
      "o@example.org",
      "unhoused-help.app/demo",
      "https://x/demo/signin?token=t",
    );
    expect(m.subject).toBe("Your sign-in link for unhoused-help.app/demo");
    expect(m.text).toContain("https://x/demo/signin?token=t");
    expect(m.text).toContain("expires in 15 minutes");
  });
});
