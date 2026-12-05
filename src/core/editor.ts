import { validateNeedAction } from "./actions.js";
import { type LinkKind, isLinkKind, validateLink } from "./links.js";
import { LIMITS, type NeedKind, isNeedKind } from "./needs.js";
import { checkText } from "./safety.js";

/**
 * The owner's editor, as pure functions: what was submitted, whether it's
 * safe to save, and which needs actually changed (only those get a new date).
 */

/** Dates on the page are local to the person. One zone for now; per-profile later. */
export const DEFAULT_TIME_ZONE = "America/Chicago";
/** Most needs one page can list. */
export const MAX_NEEDS = 20;

/** Today's date as YYYY-MM-DD in a time zone: what the "Updated" date on a need shows. */
export function todayIn(timeZone: string, now: Date): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export interface NeedInput {
  /** null for the "Add a need" row. */
  id: string | null;
  kind: string;
  label: string;
  note: string;
  active: boolean;
  actionLabel: string;
  actionUrl: string;
  remove: boolean;
  /** Met: the page shows "Done, thank you!". */
  done: boolean;
}

export interface ProfileInput {
  intro: string;
  cantUse: string;
}

export interface FieldIssue {
  /** Matches the form field's id, so the page can point at it. */
  field: string;
  level: "error" | "warning";
  message: string;
}

/**
 * The form field id for one part of a need. Issues name fields by this id, so the page can put each
 * message next to its field (aria-describedby) and the tests can find it.
 */
export function needField(id: string | null, name: string): string {
  return `need-${id ?? "new"}-${name}`;
}

/**
 * Length and safety issues for one field. A phone number (checkText's "block") becomes an error,
 * which stops the save. Addresses, times and routines become warnings, which need "Save anyway".
 */
function textIssues(field: string, value: string, max: number | null): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (max !== null && value.length > max) {
    issues.push({
      field,
      level: "error",
      message: `Too long: ${String(value.length)} of ${String(max)} characters.`,
    });
  }
  for (const i of checkText(value).issues) {
    issues.push({
      field,
      level: i.level === "block" ? "error" : "warning",
      message: `${i.message} (“${i.match}”)`,
    });
  }
  return issues;
}

/** Needs that will exist after saving: not removed, and the new row only if it has a label. */
export function keptNeeds(needs: readonly NeedInput[]): NeedInput[] {
  return needs.filter((n) => !n.remove && (n.id !== null || n.label.trim() !== ""));
}

/**
 * Every rule for the intro, the can't-take line and the needs: required fields, lengths, the safety
 * checks, and need buttons' links. Errors stop the save; warnings need confirming (see warningKey).
 */
export function checkEditor(profile: ProfileInput, needs: readonly NeedInput[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  if (profile.intro.trim() === "")
    issues.push({ field: "intro", level: "error", message: "Write a short intro." });
  issues.push(...textIssues("intro", profile.intro, LIMITS.intro));
  issues.push(...textIssues("cant-use", profile.cantUse, 280));

  const kept = keptNeeds(needs);
  if (kept.length > MAX_NEEDS) {
    issues.push({
      field: "needs",
      level: "error",
      message: `Keep it to ${String(MAX_NEEDS)} needs or fewer.`,
    });
  }
  for (const n of kept) {
    if (!isNeedKind(n.kind))
      issues.push({ field: needField(n.id, "kind"), level: "error", message: "Pick a kind." });
    if (n.label.trim() === "")
      issues.push({ field: needField(n.id, "label"), level: "error", message: "Add a label." });
    issues.push(...textIssues(needField(n.id, "label"), n.label, LIMITS.needLabel));
    issues.push(...textIssues(needField(n.id, "note"), n.note, LIMITS.needNote));
    issues.push(...textIssues(needField(n.id, "action-label"), n.actionLabel, LIMITS.linkLabel));
    const action = validateNeedAction(n.actionLabel, n.actionUrl);
    if (!action.ok)
      issues.push({ field: needField(n.id, "action-url"), level: "error", message: action.reason });
  }
  return issues;
}

/**
 * "up:<id>" / "down:<id>" (or with a prefix, e.g. "link-up:<id>") swaps that
 * item with its neighbour; anything else leaves the order alone. The trailing
 * "add" row (id null) never moves.
 */
export function applyMove<T extends { id: string | null }>(
  items: readonly T[],
  op: string,
  prefix = "",
): T[] {
  const list = [...items];
  if (!op.startsWith(prefix)) return list;
  const m = /^(up|down):(.+)$/.exec(op.slice(prefix.length));
  if (!m) return list;
  const i = list.findIndex((n) => n.id === m[2]);
  const j = m[1] === "up" ? i - 1 : i + 1;
  const a = list[i];
  const b = list[j];
  if (i === -1 || a === undefined || b === undefined || b.id === null) return list;
  list[i] = b;
  list[j] = a;
  return list;
}

/** What's stored for a need, to compare against what was submitted. */
export interface StoredNeed {
  id: string;
  kind: NeedKind;
  label: string;
  note: string | null;
  active: boolean;
  actionLabel: string | null;
  actionUrl: string | null;
  updatedOn: string;
  doneOn: string | null;
}

/** Normalized values to save. Empty optional text becomes null. */
export function cleanNeed(n: NeedInput): {
  kind: NeedKind;
  label: string;
  note: string | null;
  active: boolean;
  actionLabel: string | null;
  actionUrl: string | null;
} {
  const opt = (s: string) => (s.trim() === "" ? null : s.trim());
  const action = validateNeedAction(n.actionLabel, n.actionUrl);
  return {
    kind: isNeedKind(n.kind) ? n.kind : "other",
    label: n.label.trim(),
    note: opt(n.note),
    active: n.active,
    actionLabel: action.ok && action.action !== null ? action.action.label : null,
    actionUrl: action.ok && action.action !== null ? action.action.url : null,
  };
}

/** Content changed (not just its position): only then does the "Updated" date move. */
export function contentChanged(stored: StoredNeed, input: NeedInput): boolean {
  const c = cleanNeed(input);
  return (
    c.kind !== stored.kind ||
    c.label !== stored.label ||
    c.note !== stored.note ||
    c.active !== stored.active ||
    c.actionLabel !== stored.actionLabel ||
    c.actionUrl !== stored.actionUrl ||
    input.done !== (stored.doneOn !== null)
  );
}

/** Identifies the exact warnings shown, so "Save anyway" can't approve warnings the person never saw. */
export function warningKey(issues: readonly FieldIssue[]): string {
  return issues
    .filter((i) => i.level === "warning")
    .map((i) => `${i.field}:${i.message}`)
    .sort()
    .join("\n");
}

/* ---------- Links (donation, resume, portfolio, other) ---------- */

export interface LinkInput {
  /** null for the "Add a link" row. */
  id: string | null;
  kind: string;
  label: string;
  url: string;
  remove: boolean;
}

export interface StoredLink {
  id: string;
  kind: LinkKind;
  label: string;
  url: string;
}

/** Most links one page can list. */
export const MAX_LINKS = 12;

/** The form field id for one part of a link; see needField. */
export function linkField(id: string | null, name: string): string {
  return `link-${id ?? "new"}-${name}`;
}

/** Links that will exist after saving: not removed, and the new row only if anything was typed in it. */
export function keptLinks(links: readonly LinkInput[]): LinkInput[] {
  return links.filter(
    (l) => !l.remove && (l.id !== null || l.label.trim() !== "" || l.url.trim() !== ""),
  );
}

/**
 * Every rule for the page's links: required fields, lengths, the safety checks on the button text,
 * and validateLink on the address (https only, and known sites must look like themselves).
 */
export function checkLinks(links: readonly LinkInput[]): FieldIssue[] {
  const issues: FieldIssue[] = [];
  const kept = keptLinks(links);
  if (kept.length > MAX_LINKS) {
    issues.push({
      field: "links",
      level: "error",
      message: `Keep it to ${String(MAX_LINKS)} links or fewer.`,
    });
  }
  for (const l of kept) {
    if (!isLinkKind(l.kind))
      issues.push({ field: linkField(l.id, "kind"), level: "error", message: "Pick a type." });
    if (l.label.trim() === "")
      issues.push({ field: linkField(l.id, "label"), level: "error", message: "Add button text." });
    issues.push(...textIssues(linkField(l.id, "label"), l.label, LIMITS.linkLabel));
    if (isLinkKind(l.kind)) {
      const checked = validateLink(l.kind, l.url);
      if (!checked.ok)
        issues.push({ field: linkField(l.id, "url"), level: "error", message: checked.reason });
    }
  }
  return issues;
}

/** Normalized values to save (only called on links that passed checkLinks). */
export function cleanLink(l: LinkInput): { kind: LinkKind; label: string; url: string } {
  const kind: LinkKind = isLinkKind(l.kind) ? l.kind : "other";
  const checked = validateLink(kind, l.url);
  return { kind, label: l.label.trim(), url: checked.ok ? checked.url : l.url.trim() };
}

/** Whether a link's saved values would change, so an unchanged page keeps its date. */
export function linkChanged(stored: StoredLink, input: LinkInput): boolean {
  const c = cleanLink(input);
  return c.kind !== stored.kind || c.label !== stored.label || c.url !== stored.url;
}
