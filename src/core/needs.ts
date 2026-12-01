/**
 * Need kinds. Kept in sync with the CHECK constraint in migrations/0001_init.sql
 * (a test enforces that). A kind is what lets later features — the resource
 * directory, a Quest Log feed — match a need without parsing its label.
 */
export const NEED_KINDS = [
  "housing",
  "work",
  "mail",
  "food",
  "showers",
  "power_wifi",
  "workspace",
  "other",
] as const;

export type NeedKind = (typeof NEED_KINDS)[number];

export function isNeedKind(value: unknown): value is NeedKind {
  return typeof value === "string" && (NEED_KINDS as readonly string[]).includes(value);
}

export const LIMITS = {
  intro: 500,
  needLabel: 80,
  needNote: 280,
  linkLabel: 60,
  displayName: 60,
} as const;
