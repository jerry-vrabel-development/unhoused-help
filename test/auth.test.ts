import { describe, expect, it } from "vitest";
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  codeHash,
  formatCode,
  isTokenShaped,
  randomCode,
  randomToken,
  readCode,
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

  it("the sign-in email has the link, the code, the page and the expiry", () => {
    const m = signInEmail(
      "o@example.org",
      "unhoused-help.app/demo",
      "https://x/demo/signin?token=t",
      "042917",
    );
    expect(m.subject).toBe("Your sign-in link for unhoused-help.app/demo");
    expect(m.text).toContain("https://x/demo/signin?token=t");
    expect(m.text).toContain("with your email: 042 917");
    expect(m.text).toContain("expire in 15 minutes");
  });

  it("codes are 6 digits, spread evenly, and forgive spaces and dashes when typed", () => {
    const seen = new Set<string>();
    const firstDigits = new Map<string, number>();
    for (let i = 0; i < 3000; i++) {
      const c = randomCode();
      expect(c).toMatch(/^\d{6}$/);
      seen.add(c);
      firstDigits.set(c[0] ?? "", (firstDigits.get(c[0] ?? "") ?? 0) + 1);
    }
    expect(seen.size).toBeGreaterThan(2950); // almost never repeats
    expect(firstDigits.size).toBe(10); // leading zeros happen too
    expect(readCode(" 042 917 ")).toBe("042917");
    expect(readCode("042-917")).toBe("042917");
    for (const bad of ["", "04291", "0429170", "abcdef", null, 42917]) {
      expect(readCode(bad)).toBeNull();
    }
    expect(formatCode("042917")).toBe("042 917");
  });

  it("a code's stored form depends on the page and the email", async () => {
    const a = await codeHash("p1", "a@example.org", "123456");
    expect(await codeHash("p1", "a@example.org", "123456")).toBe(a);
    expect(await codeHash("p2", "a@example.org", "123456")).not.toBe(a);
    expect(await codeHash("p1", "b@example.org", "123456")).not.toBe(a);
  });
});
