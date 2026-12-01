import { describe, expect, it } from "vitest";
import {
  MAX_NEEDS,
  type NeedInput,
  type LinkInput,
  MAX_LINKS,
  applyMove,
  checkEditor,
  checkLinks,
  cleanLink,
  keptLinks,
  linkChanged,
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
  done: false,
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
      doneOn: null,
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

describe("links in the editor", () => {
  const link = (over: Partial<LinkInput> = {}): LinkInput => ({
    id: "l1",
    kind: "venmo",
    label: "Venmo",
    url: "https://venmo.com/u/sam",
    remove: false,
    ...over,
  });

  it("a valid link has no issues; an empty add row is ignored", () => {
    expect(checkLinks([link(), link({ id: null, kind: "", label: "", url: "" })])).toEqual([]);
  });

  it("rejects look-alike payment sites, http, missing text and unknown types", () => {
    const issues = checkLinks([
      link({ url: "https://venmo.example.com/u/sam" }),
      link({ id: "l2", kind: "resume", url: "http://example.org/r.pdf" }),
      link({ id: "l3", label: " " }),
      link({ id: "l4", kind: "paypal" }),
    ]);
    expect(issues.map((i) => `${i.field}:${i.level}`)).toEqual([
      "link-l1-url:error",
      "link-l2-url:error",
      "link-l3-label:error",
      "link-l4-kind:error",
    ]);
  });

  it("a half-filled add row is checked", () => {
    expect(
      checkLinks([link({ id: null, kind: "resume", label: "", url: "https://example.org/r.pdf" })]),
    ).toEqual([expect.objectContaining({ field: "link-new-label", level: "error" })]);
  });

  it("runs the safety checks on button text", () => {
    expect(checkLinks([link({ label: "Call 773-555-1234" })])).toContainEqual(
      expect.objectContaining({ field: "link-l1-label", level: "error" }),
    );
  });

  it("caps the number of links", () => {
    const many = Array.from({ length: MAX_LINKS + 1 }, (_, i) => link({ id: String(i) }));
    expect(checkLinks(many)).toContainEqual(expect.objectContaining({ field: "links" }));
  });

  it("keeps, cleans and compares links", () => {
    expect(
      keptLinks([
        link(),
        link({ id: "x", remove: true }),
        link({ id: null, label: "", url: "" }),
      ]).map((l) => l.id),
    ).toEqual(["l1"]);
    expect(cleanLink(link({ label: " Venmo ", url: " https://VENMO.com/u/sam " }))).toEqual({
      kind: "venmo",
      label: "Venmo",
      url: "https://venmo.com/u/sam",
    });
    const stored = {
      id: "l1",
      kind: "venmo" as const,
      label: "Venmo",
      url: "https://venmo.com/u/sam",
    };
    expect(linkChanged(stored, link({ label: " Venmo " }))).toBe(false);
    expect(linkChanged(stored, link({ label: "Venmo @sam" }))).toBe(true);
  });

  it("link moves use their own prefix and don't move needs", () => {
    const links = [link({ id: "a" }), link({ id: "b" }), link({ id: null })];
    expect(applyMove(links, "link-up:b", "link-").map((l) => l.id)).toEqual(["b", "a", null]);
    expect(applyMove(links, "up:b", "link-").map((l) => l.id)).toEqual(["a", "b", null]);
    expect(applyMove(links, "link-up:b").map((l) => l.id)).toEqual(["a", "b", null]);
  });
});
