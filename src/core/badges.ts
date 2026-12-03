import { NEED_KINDS, type NeedKind } from "./needs.js";

/**
 * Badges for support team helpers. Most are earned and worked out from what's already
 * stored (thank-you cards and the date someone joined); a few are given by the page owner
 * by hand. Every badge has a name in words; the symbol is decoration only.
 *
 * Badges are private between two people: the helper sees their own, and the page owner sees
 * each helper's. Other team members never see them, and neither does the public page.
 */

export type BadgeKind = "milestone" | "help" | "time" | "given";

export interface Badge {
  key: string;
  kind: BadgeKind;
  name: string;
  /** What it was for, in a sentence. */
  why: string;
  symbol: string;
}

/** Earned by needs met (thank-you cards received), in order. */
export const MILESTONES: readonly { count: number; key: string; name: string; symbol: string }[] = [
  { count: 1, key: "first-help", name: "First help", symbol: "🌱" },
  { count: 5, key: "five-helps", name: "Five helps", symbol: "🌿" },
  { count: 10, key: "ten-helps", name: "Ten helps", symbol: "🌳" },
  { count: 25, key: "twenty-five-helps", name: "Twenty-five helps", symbol: "🏔️" },
];

/** Earned by helping with a kind of need at least once. */
export const HELP_BADGES: Readonly<Record<NeedKind, { name: string; symbol: string }>> = {
  housing: { name: "Home finder", symbol: "🏠" },
  work: { name: "Work ally", symbol: "💼" },
  mail: { name: "Mail and ID hero", symbol: "📬" },
  food: { name: "Kept someone fed", symbol: "🍲" },
  showers: { name: "Fresh start", symbol: "🚿" },
  power_wifi: { name: "Kept them connected", symbol: "🔌" },
  workspace: { name: "Gave them a desk", symbol: "🪑" },
  other: { name: "Above the list", symbol: "✨" },
};

/** Earned by time on the team, counted from approval. */
export const TIME_BADGES: readonly { days: number; key: string; name: string; symbol: string }[] = [
  { days: 30, key: "one-month", name: "One month on the team", symbol: "📅" },
  { days: 182, key: "six-months", name: "Six months on the team", symbol: "🗓️" },
  { days: 365, key: "one-year", name: "A year on the team", symbol: "🎉" },
];

/** Given by the page owner, from a fixed list (so there's no free text to check). */
export const GIVEN_BADGES: Readonly<Record<string, { name: string; why: string; symbol: string }>> =
  {
    "above-and-beyond": {
      name: "Above and beyond",
      why: "Went further than anyone asked.",
      symbol: "⭐",
    },
    "always-there": { name: "Always there", why: "Shows up, again and again.", symbol: "🤝" },
    "showed-up-fast": {
      name: "Showed up fast",
      why: "Helped right when it mattered.",
      symbol: "⚡",
    },
    "great-connector": {
      name: "Great connector",
      why: "Brought in people and resources.",
      symbol: "🔗",
    },
    "pet-friend": {
      name: "Friend to the pets",
      why: "Looked out for the animals too.",
      symbol: "🐾",
    },
  };

export const GIVEN_KEYS = Object.keys(GIVEN_BADGES);

export function isGivenKey(value: unknown): value is string {
  return typeof value === "string" && Object.hasOwn(GIVEN_BADGES, value);
}

const DAY = 24 * 60 * 60 * 1000;

export interface HelperRecord {
  /** The need kind of each thank-you card this helper has received. */
  cardKinds: readonly string[];
  /** When they were approved (ms), or null if unknown. */
  approvedAt: number | null;
  /** Keys of badges the owner gave them. */
  given: readonly string[];
}

/** Every badge a helper has, in a steady order: milestones, kinds of help, time, given. */
export function badgesFor(r: HelperRecord, now: number): Badge[] {
  const out: Badge[] = [];
  const helps = r.cardKinds.length;
  for (const m of MILESTONES) {
    if (helps >= m.count) {
      out.push({
        key: m.key,
        kind: "milestone",
        name: m.name,
        why: m.count === 1 ? "Helped meet a need." : `Helped meet ${String(m.count)} needs.`,
        symbol: m.symbol,
      });
    }
  }
  for (const kind of NEED_KINDS) {
    if (r.cardKinds.includes(kind)) {
      const b = HELP_BADGES[kind];
      out.push({
        key: `help-${kind}`,
        kind: "help",
        name: b.name,
        why: "For the kind of help they gave.",
        symbol: b.symbol,
      });
    }
  }
  if (r.approvedAt !== null) {
    for (const t of TIME_BADGES) {
      if (now - r.approvedAt >= t.days * DAY) {
        out.push({
          key: t.key,
          kind: "time",
          name: t.name,
          why: "Stuck with it.",
          symbol: t.symbol,
        });
      }
    }
  }
  for (const key of GIVEN_KEYS) {
    const g = GIVEN_BADGES[key];
    if (g !== undefined && r.given.includes(key)) {
      out.push({ key: `given-${key}`, kind: "given", name: g.name, why: g.why, symbol: g.symbol });
    }
  }
  return out;
}

/** The next milestone and how many more helps it takes, or null after the last one. */
export function nextMilestone(helps: number): { name: string; toGo: number } | null {
  const next = MILESTONES.find((m) => m.count > helps);
  return next === undefined ? null : { name: next.name, toGo: next.count - helps };
}
