import { describe, expect, it } from "vitest";
import { checkText } from "../src/core/safety.js";

const codes = (text: string) => checkText(text).issues.map((i) => i.code);

describe("checkText: phone numbers are blocked", () => {
  it.each([
    "Call me at 773-555-1234",
    "(773) 555 1234",
    "+1 773 555 1234",
    "text 7735551234 anytime",
    "773.555.1234",
  ])("blocks %s", (text) => {
    const report = checkText(text);
    expect(report.canSave).toBe(false);
    expect(codes(text)).toContain("phone");
  });

  it.each([
    "Updated 2026-12-01",
    "I'm 57 and Bash is 6",
    "Zip 60626",
    "Saving toward $1,200 deposit",
    "12/01/2026",
  ])("does not block %s", (text) => {
    expect(checkText(text).canSave).toBe(true);
    expect(codes(text)).not.toContain("phone");
  });
});

describe("checkText: street addresses warn", () => {
  it.each([
    "I stay near 1200 W Morse Ave",
    "Mail to 4321 N. Example Ter",
    "50 Sheridan Road",
    "corner of Morse and Sheridan",
  ])("warns on %s", (text) => {
    const report = checkText(text);
    expect(report.canSave).toBe(true);
    expect(codes(text)).toContain("street_address");
  });

  it.each(["Rogers Park, Chicago", "Housing that takes dogs", "I have 2 bags and a dog"])(
    "does not warn on %s",
    (text) => {
      expect(codes(text)).not.toContain("street_address");
    },
  );
});

describe("checkText: times and routines warn", () => {
  it.each([
    ["I'm at the library at 7", "time_of_day"],
    ["Usually there by 9pm", "time_of_day"],
    ["Find me 10:30 most days", "time_of_day"],
    ["7 p.m. works", "time_of_day"],
    ["Every morning I walk Bash", "routine"],
    ["Most nights I'm nearby", "routine"],
    ["nightly", "routine"],
  ])("warns on %s", (text, code) => {
    const report = checkText(text);
    expect(report.canSave).toBe(true);
    expect(codes(text)).toContain(code);
  });

  it.each([
    "Bash is calm and house-trained",
    "Looking for work at 30 years of experience",
    "Rent help at 50% would change everything",
    "Updated Dec 1",
  ])("does not warn on %s", (text) => {
    expect(checkText(text).issues).toEqual([]);
  });
});

describe("checkText: report shape", () => {
  it("returns the matched text so the editor can point at it", () => {
    const [issue] = checkText("call 773-555-1234").issues;
    expect(issue).toMatchObject({ level: "block", code: "phone", match: "773-555-1234" });
    expect(issue?.message).toMatch(/email/);
  });

  it("clean text has no issues", () => {
    expect(checkText("Housing that takes dogs")).toEqual({ canSave: true, issues: [] });
  });
});
