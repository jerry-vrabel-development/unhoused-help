import { describe, expect, it } from "vitest";
import { lastUpdated, parseNeedRow, parseProfileRow } from "../src/core/profile.js";

const profileRow = {
  id: "p",
  slug: "jerry",
  display_name: "Jerry & Bash",
  intro: "Intro",
  area: "Rogers Park, Chicago",
  contact_email: "e@example.org",
  updated_at: "2026-12-01T10:00:00Z",
};

describe("parseProfileRow", () => {
  it("keeps only the date of updated_at", () => {
    expect(parseProfileRow(profileRow)?.updatedOn).toBe("2026-12-01");
  });
  it.each(["id", "slug", "display_name", "intro", "area", "contact_email", "updated_at"])(
    "rejects a row missing %s",
    (key) => {
      expect(parseProfileRow({ ...profileRow, [key]: null })).toBeNull();
      expect(parseProfileRow({ ...profileRow, [key]: "  " })).toBeNull();
    },
  );
  it("rejects a bad date", () => {
    expect(parseProfileRow({ ...profileRow, updated_at: "yesterday" })).toBeNull();
  });
});

describe("parseNeedRow", () => {
  const need = { kind: "food", label: "Food", note: null, updated_on: "2026-12-01" };
  it("accepts a need with no note", () => {
    expect(parseNeedRow(need)).toEqual({
      kind: "food",
      label: "Food",
      note: null,
      updatedOn: "2026-12-01",
      action: null,
      doneOn: null,
    });
  });
  it.each([{ kind: "address" }, { label: "" }, { updated_on: null }, { updated_on: "2026-02-30" }])(
    "rejects %o",
    (patch) => {
      expect(parseNeedRow({ ...need, ...patch })).toBeNull();
    },
  );
});

describe("lastUpdated", () => {
  it("is the newest date on the page", () => {
    const profile = parseProfileRow(profileRow);
    if (profile === null) throw new Error("fixture");
    const need = (d: string) => ({
      kind: "food" as const,
      label: "Food",
      note: null,
      updatedOn: d,
      action: null,
      doneOn: null,
    });
    expect(lastUpdated({ profile, needs: [], links: [] })).toBe("2026-12-01");
    expect(
      lastUpdated({ profile, needs: [need("2026-11-01"), need("2026-12-24")], links: [] }),
    ).toBe("2026-12-24");
  });
});

describe("parseNeedRow: actions", () => {
  const need = { kind: "work", label: "Work", note: null, updated_on: "2026-12-01" };
  it("keeps a valid action", () => {
    expect(
      parseNeedRow({
        ...need,
        action_label: "View my resume",
        action_url: "https://example.org/r.pdf",
      })?.action,
    ).toEqual({ label: "View my resume", url: "https://example.org/r.pdf" });
  });
  it("drops a bad action but keeps the need", () => {
    const parsed = parseNeedRow({
      ...need,
      action_label: "Pay",
      action_url: "https://venmo.example.com/x",
    });
    expect(parsed?.label).toBe("Work");
    expect(parsed?.action).toBeNull();
  });
});
