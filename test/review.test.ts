import { describe, expect, it } from "vitest";
import { reviewProfile } from "../src/core/review.js";

const profile = {
  slug: "sam",
  display_name: "Sam & Pepper",
  intro: "I'm Sam. Pepper is my dog.",
  area: "Sample Park, Example City",
  contact_email: "sam@example.org",
  work_email: null,
  cant_use: "Large items.",
  owner_email: "sam@example.org",
};
const need = {
  kind: "housing",
  label: "Housing that takes dogs",
  note: "Pepper is calm.",
  action_label: null,
  action_url: null,
};
const link = { kind: "venmo", label: "Venmo", url: "https://venmo.com/u/sam" };

const levels = (findings: ReturnType<typeof reviewProfile>) =>
  findings.map((f) => `${f.level}:${f.where}`);

describe("reviewProfile", () => {
  it("a clean profile has no findings", () => {
    expect(reviewProfile(profile, [need], [link])).toEqual([]);
  });

  it("blocks a phone number anywhere", () => {
    const f = reviewProfile({ ...profile, intro: "Call 773-555-1234" }, [], []);
    expect(levels(f)).toContain("error:intro");
  });

  it("warns on an address or routine in a note", () => {
    const f = reviewProfile(
      profile,
      [{ ...need, note: "Every morning near 1200 W Morse Ave" }],
      [],
    );
    expect(f.filter((x) => x.level === "warning").map((x) => x.where)).toEqual([
      "need 1 (Housing that takes dogs) note",
      "need 1 (Housing that takes dogs) note",
    ]);
  });

  it("checks the can't-take line too", () => {
    expect(levels(reviewProfile({ ...profile, cant_use: "text me 7735551234" }, [], []))).toContain(
      "error:cant_use",
    );
  });

  it.each([
    [{ slug: "Sam" }, "error:slug"],
    [{ slug: "edit" }, "error:slug"],
    [{ intro: "  " }, "error:intro"],
    [{ intro: "x".repeat(501) }, "error:intro"],
    [{ contact_email: "not-an-email" }, "error:contact_email"],
    [{ owner_email: "" }, "error:owner_email"],
    [{ work_email: "jobs@" }, "error:work_email"],
  ])("profile %o → %s", (patch, expected) => {
    expect(levels(reviewProfile({ ...profile, ...patch }, [], []))).toContain(expected);
  });

  it("accepts a valid work email", () => {
    expect(reviewProfile({ ...profile, work_email: "jobs@example.org" }, [], [])).toEqual([]);
  });

  it("checks needs: kind, label, length and buttons", () => {
    const f = reviewProfile(
      profile,
      [
        { ...need, kind: "address" },
        { ...need, label: "" },
        { ...need, note: "x".repeat(281) },
        { ...need, action_label: "Pay", action_url: "https://venmo.example.com/x" },
      ],
      [],
    );
    const text = f.map((x) => `${x.where}: ${x.message}`).join("\n");
    expect(text).toMatch(/need 1 .*Unknown kind: address/);
    expect(text).toMatch(/need 2 \(no label\): Missing label/);
    expect(text).toMatch(/need 3 .* note: Too long: 281 of 280/);
    expect(text).toMatch(/need 4 .* button: Payment links must be/);
  });

  it("checks links against their real hosts", () => {
    const f = reviewProfile(
      profile,
      [],
      [
        { ...link, url: "https://venmo.example.com/u/sam" },
        { kind: "x", label: "", url: "" },
      ],
    );
    expect(f.map((x) => x.where)).toEqual(["link 1 (Venmo)", "link 2 (no label)"]);
  });
});
