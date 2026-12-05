/**
 * Link kinds and the hosts each may point to. Payment links are pinned to the
 * real service so a hosted page can't send donors to a look-alike site.
 * Adding a service is one entry here plus a test; no migration.
 */
export const LINK_RULES = {
  venmo: { hosts: ["venmo.com", "account.venmo.com"], payment: true },
  stripe: { hosts: ["buy.stripe.com"], payment: true },
  gofundme: { hosts: ["gofundme.com", "www.gofundme.com", "gf.me"], payment: true },
  cashapp: { hosts: ["cash.app"], payment: true },
  resume: { hosts: null, payment: false },
  portfolio: { hosts: null, payment: false },
  other: { hosts: null, payment: false },
} as const satisfies Record<string, { hosts: readonly string[] | null; payment: boolean }>;

export type LinkKind = keyof typeof LINK_RULES;

/** How each kind is named to people. */
export const LINK_NAMES: Readonly<Record<LinkKind, string>> = {
  venmo: "Venmo",
  stripe: "Stripe",
  gofundme: "GoFundMe",
  cashapp: "Cash App",
  resume: "resume",
  portfolio: "portfolio",
  other: "",
};

export function isLinkKind(value: unknown): value is LinkKind {
  return typeof value === "string" && Object.hasOwn(LINK_RULES, value);
}

export type LinkResult = { ok: true; url: string } | { ok: false; reason: string };

/**
 * The only gate between an address someone typed and an href on a page: https only, no username or
 * password, and a link of a known kind (Venmo, Cash App, ...) must be on that site's own domain, so a
 * look-alike can't pose as one. Returns the address normalized.
 */
export function validateLink(kind: unknown, rawUrl: unknown): LinkResult {
  if (!isLinkKind(kind)) return { ok: false, reason: "Unknown link type." };
  if (typeof rawUrl !== "string" || rawUrl.trim() === "") {
    return { ok: false, reason: "Add a link." };
  }
  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    return { ok: false, reason: "That doesn't look like a web address." };
  }
  if (url.protocol !== "https:") return { ok: false, reason: "Links must start with https://" };
  if (url.username !== "" || url.password !== "") {
    return { ok: false, reason: "Links can't contain a username or password." };
  }
  const allowed: readonly string[] | null = LINK_RULES[kind].hosts;
  if (allowed !== null && !allowed.includes(url.hostname)) {
    return {
      ok: false,
      reason: `A ${LINK_NAMES[kind]} link must be on ${allowed.join(" or ")}.`,
    };
  }
  return { ok: true, url: url.toString() };
}
