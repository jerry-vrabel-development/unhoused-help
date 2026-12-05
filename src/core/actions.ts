import { validateLink } from "./links.js";

/**
 * Ways a visitor can act on a page. Everything here builds links that open the
 * visitor's own apps (email, messages); nothing is sent or stored by us.
 */

function query(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join("&");
}

/** "I can help with this": an email to the page owner about one specific need. */
export function helpWithNeedMailto(contactEmail: string, needLabel: string): string {
  return `mailto:${contactEmail}?${query({
    subject: `I can help: ${needLabel}`,
    body: `Hi, I saw your page and I can help with "${needLabel}". Here's what I can offer:\n\n`,
  })}`;
}

/** "Can you use this?": an offer of something that isn't on the list. */
export function offerMailto(contactEmail: string): string {
  return `mailto:${contactEmail}?${query({
    subject: "Can you use this?",
    body: "Hi, I saw your page. I have something that isn't on your list:\n\n",
  })}`;
}

function shareText(displayName: string, pageUrl: string): string {
  return `Here's what actually helps ${displayName} right now: ${pageUrl}`;
}

/** Opens the visitor's messaging app. `sms:?&body=` works on both Android and iPhone. */
export function shareBySms(displayName: string, pageUrl: string): string {
  return `sms:?&${query({ body: shareText(displayName, pageUrl) })}`;
}

export function shareByEmail(displayName: string, pageUrl: string): string {
  return `mailto:?${query({
    subject: `How to help ${displayName}`,
    body: `${shareText(displayName, pageUrl)}\n`,
  })}`;
}

/**
 * A need's optional direct action. Any https link is allowed; known payment
 * sites must be their real hosts (a look-alike Venmo is rejected).
 */
export type ActionResult =
  { ok: true; action: { label: string; url: string } | null } | { ok: false; reason: string };

const PAYMENT_LOOKALIKE = /(venmo|stripe|gofundme|cash\.?app|paypal)/i;

/**
 * A need's optional button (label + link). Same rules as page links, plus: an address that looks
 * like a payment site must be the real Venmo, Stripe, GoFundMe or Cash App, so a look-alike can't
 * collect money.
 */
export function validateNeedAction(label: unknown, url: unknown): ActionResult {
  const text = typeof label === "string" ? label.trim() : "";
  const link = typeof url === "string" ? url.trim() : "";
  if (text === "" && link === "") return { ok: true, action: null };
  if (text === "") return { ok: false, reason: "Add button text for the link." };
  if (link === "") return { ok: false, reason: "Add a link for the button." };

  const checked = validateLink("other", link);
  if (!checked.ok) return checked;
  const host = new URL(checked.url).hostname;
  if (PAYMENT_LOOKALIKE.test(host)) {
    for (const kind of ["venmo", "stripe", "gofundme", "cashapp"] as const) {
      if (validateLink(kind, checked.url).ok) {
        return { ok: true, action: { label: text, url: checked.url } };
      }
    }
    return {
      ok: false,
      reason: "Payment links must be the real Venmo, Stripe, GoFundMe or Cash App address.",
    };
  }
  return { ok: true, action: { label: text, url: checked.url } };
}
