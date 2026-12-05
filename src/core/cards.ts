import type { NeedKind } from "./needs.js";

/**
 * Thank-you cards. The surprise is in how thanks is said, never in what anyone
 * gets for giving: cards have no cash value, nobody pays for a draw, and the
 * owner decides who gets one.
 */

export type Rarity = "common" | "rare" | "legendary";

export interface Card {
  key: string;
  title: string;
  /** Decorative only; the title always carries the meaning. */
  emoji: string;
  line: string;
  rarity: Rarity;
}

const c = (
  key: string,
  emoji: string,
  title: string,
  line: string,
  rarity: Rarity = "common",
): Card => ({
  key,
  emoji,
  title,
  line,
  rarity,
});

export const CARD_SETS: Readonly<Record<NeedKind, readonly Card[]>> = {
  housing: [
    c("door-opener", "🚪", "Door Opener", "You helped open a door."),
    c("keystone", "🗝️", "Keystone", "You helped hold everything up."),
    c("home-builder", "🏡", "Home Builder", "You helped build a way home.", "rare"),
  ],
  work: [
    c("career-ally", "💼", "Career Ally", "You helped someone get back to work."),
    c("reference-star", "⭐", "Reference Star", "You vouched, and it mattered."),
    c(
      "opportunity-maker",
      "🚀",
      "Opportunity Maker",
      "You made an opening where there wasn't one.",
      "rare",
    ),
  ],
  mail: [
    c("postmaster", "📮", "Postmaster", "You gave the mail somewhere to land."),
    c("address-angel", "✉️", "Address Angel", "Job offers and IDs can find their way now."),
    c("lifeline", "📬", "Lifeline", "You kept an important line open.", "rare"),
  ],
  food: [
    c("full-bowl", "🍲", "Full Bowl", "You filled a bowl, maybe two."),
    c("pantry-hero", "🥫", "Pantry Hero", "You stocked the shelf."),
    c("feast-maker", "🧺", "Feast Maker", "You made a meal feel like a feast.", "rare"),
  ],
  showers: [
    c("shower-hero", "🚿", "Shower Hero", "You gave a fresh start."),
    c("fresh-start", "🧼", "Fresh Start", "Clean, warm, human. Thank you."),
    c("clean-slate", "✨", "Clean Slate", "You gave more than a shower.", "rare"),
  ],
  power_wifi: [
    c("power-up", "🔌", "Power Up", "You kept the phone alive and the search going."),
    c("signal-booster", "📶", "Signal Booster", "You kept the connection open."),
    c("lightning-bringer", "⚡", "Lightning Bringer", "You brought the power.", "rare"),
  ],
  workspace: [
    c("warm-seat", "☕", "Warm Seat", "You gave a warm place to work."),
    c("desk-keeper", "🪑", "Desk Keeper", "A seat, a table, a day of work."),
    c("sanctuary", "🏛️", "Sanctuary", "You made room to get things done.", "rare"),
  ],
  other: [
    c("kind-soul", "💛", "Kind Soul", "You showed up. That matters."),
    c("good-neighbor", "🤝", "Good Neighbor", "Neighbors like you make the difference."),
    c("bright-spot", "🌟", "Bright Spot", "You were the best part of the day.", "rare"),
  ],
};

export const LEGENDARY: Card = c(
  "from-the-heart",
  "💌",
  "From the Heart",
  "A personal thank-you.",
  "legendary",
);

export const RARE_CHANCE = 0.2;

/**
 * Draws a card. A personal note always makes it legendary: a handwritten
 * thank-you should be the rarest thing. `roll` is in [0, 1).
 */
export function drawCard(kind: NeedKind, hasNote: boolean, roll: number): Card {
  if (hasNote) return LEGENDARY;
  const set = CARD_SETS[kind];
  const rares = set.filter((x) => x.rarity === "rare");
  const commons = set.filter((x) => x.rarity === "common");
  if (roll < RARE_CHANCE && rares.length > 0) {
    return rares[Math.floor((roll / RARE_CHANCE) * rares.length)] ?? (rares[0] as Card);
  }
  const r = (roll - RARE_CHANCE) / (1 - RARE_CHANCE);
  return commons[Math.floor(Math.max(0, r) * commons.length)] ?? (commons[0] as Card);
}

/** The card stored under a key, or null if that key isn't in the sets anymore. */
export function cardByKey(key: string): Card | null {
  if (key === LEGENDARY.key) return LEGENDARY;
  for (const set of Object.values(CARD_SETS)) {
    const found = set.find((x) => x.key === key);
    if (found) return found;
  }
  return null;
}

export const RARITY_LABEL: Readonly<Record<Rarity, string>> = {
  common: "Card",
  rare: "Rare card",
  legendary: "Legendary card",
};

export function thanksEmail(opts: {
  to: string;
  helperName: string;
  fromName: string;
  needLabel: string;
  link: string;
}): { to: string; subject: string; text: string } {
  return {
    to: opts.to,
    subject: `${opts.fromName} sent you something`,
    text: [
      `${opts.helperName},`,
      "",
      `${opts.fromName} sent you a thank-you card for helping with "${opts.needLabel}".`,
      "",
      `Open it: ${opts.link}`,
      "",
      "It's yours to keep and share. Thank you for showing up.",
    ].join("\n"),
  };
}
