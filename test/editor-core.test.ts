import { describe, expect, it } from "vitest";
import {
  MAX_NEEDS,
  type NeedInput,
  applyMove,
  checkEditor,
  contentChanged,
  keptNeeds,
  todayIn,
  warningKey,
} from "../src/core/editor.js";

const need = (over: Partial<NeedInput> = {}): NeedInput => ({
  id: "a",
  kind: "food",
  label: "Food",
  note: "",
  active: true,
  actionLabel: "",
  actionUrl: "",
  remove: false,
  ...over,
});
const profile = { intro: "Hi, I'm Sam.", cantUse: "" };

describe("todayIn", () => {
  it("uses the person's local date, not UTC", () => {
    // 01:30 UTC on Dec 2 is still Dec 1 in Chicago.
    expect(todayIn("America/Chicago", new Date("2026-12-02T01:30:00Z"))).toBe("2026-12-01");
    expect(todayIn("UTC", new Date("2026-12-02T01:30:00Z"))).toBe("2026-12-02");
  });
});

describe("checkEditor", () => {
  it("a clean form has no issues", () => {
    expect(checkEditor(profile, [need(), need({ id: null, label: "" })])).toEqual([]);
  });

  it("blocks a phone number and points at the field", () => {
    const issues = checkEditor(profile, [need({ note: "text 773-555-1234" })]);
    expect(issues).toContainEqual(
      expect.objectContaining({ field: "need-a-note", level: "error" }),
    );
  });

  it("warns on a routine in the intro", () => {
    const issues = checkEditor({ ...profile, intro: "I'm by the lake every morning" }, []);
    expect(issues).toEqual([expect.objectContaining({ field: "intro", level: "warning" })]);
  });

  it("requires an intro, a label and a kind", () => {
    const issues = checkEditor({ ...profile, intro: " " }, [need({ label: "", kind: "" })]);
    expect(issues.map((i) => `${i.level}:${i.field}`)).toEqual([
      "error:intro",
      "error:need-a-kind",
      "error:need-a-label",
    ]);
  });

  it("ignores removed needs and an empty new row, but checks a filled new row", () => {
    expect(checkEditor(profile, [need({ remove: true, note: "773-555-1234" })])).toEqual([]);
    expect(checkEditor(profile, [need({ id: null, label: "Socks", kind: "" })])).toContainEqual(
      expect.objectContaining({ field: "need-new-kind" }),
    );
  });

  it("checks button links and lengths", () => {
    const issues = checkEditor(profile, [
      need({ actionLabel: "Pay", actionUrl: "https://venmo.example.com/x" }),
      need({ id: "b", label: "x".repeat(81) }),
      need({ id: "c", actionLabel: "Go", actionUrl: "" }),
    ]);
    expect(issues.map((i) => i.field)).toEqual([
      "need-a-action-url",
      "need-b-label",
      "need-c-action-url",
    ]);
  });

  it("caps the number of needs", () => {
    const many = Array.from({ length: MAX_NEEDS + 1 }, (_, i) => need({ id: String(i) }));
    expect(checkEditor(profile, many)).toContainEqual(
      expect.objectContaining({ field: "needs", level: "error" }),
    );
  });

  it("checks the can't-take line", () => {
    expect(checkEditor({ ...profile, cantUse: "x".repeat(281) }, [])).toContainEqual(
      expect.objectContaining({ field: "cant-use", level: "error" }),
    );
  });
});

describe("applyMove", () => {
  const list = [
    need({ id: "a" }),
    need({ id: "b" }),
    need({ id: "c" }),
    need({ id: null, label: "" }),
  ];
  const ids = (l: NeedInput[]) => l.map((n) => n.id);
  it("swaps with the neighbour", () => {
    expect(ids(applyMove(list, "up:b"))).toEqual(["b", "a", "c", null]);
    expect(ids(applyMove(list, "down:b"))).toEqual(["a", "c", "b", null]);
  });
  it("does nothing at the edges, for unknown ids, or for other ops", () => {
    expect(ids(applyMove(list, "up:a"))).toEqual(["a", "b", "c", null]);
    expect(ids(applyMove(list, "down:c"))).toEqual(["a", "b", "c", null]); // never past the new row
    expect(ids(applyMove(list, "up:zzz"))).toEqual(["a", "b", "c", null]);
    expect(ids(applyMove(list, "save"))).toEqual(["a", "b", "c", null]);
  });
});

describe("keptNeeds and contentChanged", () => {
  it("keeps existing needs and a filled new row only", () => {
    const kept = keptNeeds([
      need(),
      need({ id: "b", remove: true }),
      need({ id: null, label: "  " }),
    ]);
    expect(kept.map((n) => n.id)).toEqual(["a"]);
  });

  it("detects real changes, not whitespace or empty-vs-null", () => {
    const stored = {
      id: "a",
      kind: "food" as const,
      label: "Food",
      note: null,
      active: true,
      actionLabel: null,
      actionUrl: null,
      updatedOn: "2026-11-01",
    };
    expect(contentChanged(stored, need({ label: " Food ", note: "  " }))).toBe(false);
    expect(contentChanged(stored, need({ note: "Dog food too" }))).toBe(true);
    expect(contentChanged(stored, need({ active: false }))).toBe(true);
    expect(contentChanged(stored, need({ kind: "other" }))).toBe(true);
    expect(
      contentChanged(stored, need({ actionLabel: "Go", actionUrl: "https://example.org" })),
    ).toBe(true);
  });
});

describe("warningKey", () => {
  it("is empty without warnings and stable for the same warnings", () => {
    expect(warningKey([{ field: "a", level: "error", message: "x" }])).toBe("");
    const w = [
      { field: "b", level: "warning" as const, message: "2" },
      { field: "a", level: "warning" as const, message: "1" },
    ];
    expect(warningKey(w)).toBe(warningKey([...w].reverse()));
  });
});
