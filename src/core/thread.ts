import { type RawHtml, html } from "./html.js";
import { type SafetyCode, checkText } from "./safety.js";

/** The support team thread, as pure rules. */

export const THREAD_LIMITS = { body: 2000, shown: 100, updatesShown: 5 } as const;

/** "Jerry & Bash" → "Jerry". The person, for sentences like "Jerry approves every member". */
export function ownerFirstName(displayName: string): string {
  const first = displayName.split(" & ")[0]?.trim() ?? "";
  return first === "" ? displayName : first;
}

/**
 * In the thread, people may want to swap a phone number or say where to meet,
 * so nothing is blocked. Everything the public page blocks or warns about is a
 * warning here instead, because everyone on the team will see it.
 */
const THREAD_WARNINGS: Record<SafetyCode, string> = {
  phone: "This looks like a phone number.",
  street_address: "This looks like a street address.",
  time_of_day: "This looks like a time of day.",
  routine: 'This sounds like a routine (like "every morning").',
};

export interface MessageWarning {
  code: SafetyCode;
  message: string;
}

export type MessageCheck =
  { ok: true; body: string; warnings: MessageWarning[] } | { ok: false; error: string };

export function checkMessage(raw: string): MessageCheck {
  const body = raw.replace(/\r\n?/g, "\n").trim();
  if (body === "") return { ok: false, error: "Write something first." };
  if (body.length > THREAD_LIMITS.body) {
    return {
      ok: false,
      error: `Keep it under ${String(THREAD_LIMITS.body)} characters (this is ${String(body.length)}).`,
    };
  }
  const seen = new Set<SafetyCode>();
  const warnings: MessageWarning[] = [];
  for (const issue of checkText(body).issues) {
    if (seen.has(issue.code)) continue;
    seen.add(issue.code);
    warnings.push({ code: issue.code, message: THREAD_WARNINGS[issue.code] });
  }
  return { ok: true, body, warnings };
}

/** What the person confirmed. Posting anyway only counts for the exact warnings they saw. */
export function messageWarningKey(warnings: readonly MessageWarning[]): string {
  return warnings
    .map((w) => w.code)
    .sort()
    .join(",");
}

// https links only. Trailing punctuation belongs to the sentence, not the link.
const LINK = /https:\/\/[^\s<>"']+/g;
const TRAILING = /[.,;:!?)\]]+$/;

/** Message text as HTML: escaped, with https links made clickable. */
export function linkify(text: string): RawHtml {
  const parts: RawHtml[] = [];
  let last = 0;
  for (const m of text.matchAll(LINK)) {
    const start = m.index;
    const url = m[0].replace(TRAILING, "");
    if (url.length <= "https://".length) continue;
    parts.push(html`${text.slice(last, start)}`);
    parts.push(html`<a href="${url}" rel="nofollow noopener noreferrer">${url}</a>`);
    last = start + url.length;
  }
  parts.push(html`${text.slice(last)}`);
  return html`${parts}`;
}

/** "Dec 1, 3:07 PM" in the profile's time zone. */
export function formatWhen(ms: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(ms));
}

type Email = { to: string; subject: string; text: string };

/** Sent when the owner approves someone (or sends it again from the editor). */
export function welcomeEmail(opts: {
  to: string;
  memberName: string;
  displayName: string;
  pageAddress: string;
  teamUrl: string;
}): Email {
  const owner = ownerFirstName(opts.displayName);
  return {
    to: opts.to,
    subject: `You're on the support team for ${opts.displayName}`,
    text: [
      `Hi ${opts.memberName},`,
      "",
      `${owner} added you to the support team at ${opts.pageAddress}.`,
      "",
      `The team page has updates from ${owner} and a thread where the team coordinates:`,
      opts.teamUrl,
      "",
      `To sign in, enter this email address (${opts.to}) there and you'll get a one-time link.`,
      "",
      "Members see each other's names, never emails. Anything you post there is seen by everyone on the team.",
      "You can leave anytime from the team page, and your details are deleted.",
    ].join("\n"),
  };
}

/** An owner update, emailed to every member who hasn't turned these off. */
export function updateEmail(opts: {
  to: string;
  displayName: string;
  body: string;
  teamUrl: string;
  /** Turns off update emails for this person, no sign-in needed. */
  unsubscribeUrl: string;
}): Email {
  const owner = ownerFirstName(opts.displayName);
  return {
    to: opts.to,
    subject: `Update from ${owner} (support team)`,
    text: [
      opts.body,
      "",
      `— ${owner}`,
      "",
      `Reply on the team page: ${opts.teamUrl}`,
      "(Replies to this email aren't read.)",
      "",
      `You get these because you're on the support team for ${opts.displayName}.`,
      `Stop these emails: ${opts.unsubscribeUrl}`,
      "(You stay on the team, and updates still show on the team page.)",
    ].join("\n"),
  };
}

/** To the owner, when someone on the team says "I've got this". */
export function claimAlertEmail(opts: {
  to: string;
  memberName: string;
  needLabel: string;
  teamUrl: string;
}): Email {
  return {
    to: opts.to,
    subject: `${opts.memberName} said "I've got this": ${opts.needLabel}`,
    text: [
      `${opts.memberName} on your support team said they've got "${opts.needLabel}".`,
      "",
      `When it's done, mark it met and thank them in one tap: ${opts.teamUrl}#needs-h`,
      "",
      "If it falls through, they can release it, or you can release it from the Team tab.",
    ].join("\n"),
  };
}
