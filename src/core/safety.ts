/**
 * Safety checks for every piece of free text a person writes on their page
 * (intro, need labels and notes, link labels).
 *
 * The rule: nothing on a page should reveal where someone sleeps or when they
 * will be somewhere, and no phone numbers.
 *
 * - "block": the text cannot be saved (phone numbers).
 * - "warn":  the person sees a plain-language warning and must confirm
 *            (street addresses, times of day, routines).
 *
 * These are guardrails, not guarantees. A determined or careless writer can
 * get around a pattern; the editor copy says so, and the schema simply has no
 * field for an address, phone or schedule.
 */

export type SafetyLevel = "block" | "warn";
export type SafetyCode = "phone" | "street_address" | "time_of_day" | "routine";

export interface SafetyIssue {
  level: SafetyLevel;
  code: SafetyCode;
  message: string;
  /** The text that triggered the issue, so the editor can point at it. */
  match: string;
}

export interface SafetyReport {
  /** True when nothing blocks saving. Warnings still need confirming. */
  canSave: boolean;
  issues: SafetyIssue[];
}

const MESSAGES: Record<SafetyCode, string> = {
  phone: "Phone numbers can't go on your page. People can reach you by email.",
  street_address: "This looks like a street address. Your page should only name your neighborhood.",
  time_of_day: "This looks like a time of day. Times can tell people when to find you somewhere.",
  routine:
    'This sounds like a routine (like "every morning"). Routines can tell people where to find you.',
};

// A run of digits and phone punctuation. Counted afterwards: 10–15 digits is a phone number.
const PHONE_CANDIDATE = /\+?\(?\d[\d\s().-]{6,}\d/g;

const STREET_SUFFIX =
  "st|street|ave|avenue|ter|terrace|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|pkwy|parkway|way|hwy|highway|sq|square";
// "4321 N Example Ter", "1200 W. Morse Ave", "50 Sheridan Road"
const STREET_ADDRESS = new RegExp(
  String.raw`\b\d{1,6}\s+(?:[nsew]\.?\s+)?(?:[a-z0-9'.]+\s+){0,3}(?:${STREET_SUFFIX})\b\.?`,
  "gi",
);
// "corner of Morse and Sheridan"
const CORNER_OF = /\bcorner of\s+[a-z0-9'. ]+?\s+(?:and|&)\s+[a-z0-9'.]+/gi;

// "7pm", "7 p.m.", "10:30"
const CLOCK_TIME = /\b\d{1,2}(?::\d{2})?\s?(?:am|pm|a\.m\.|p\.m\.)(?![a-z])|\b\d{1,2}:\d{2}\b/gi;
// "at 7", "around 6", "by 9" — not "at 57%" or "at 30 years"
const AT_HOUR =
  /\b(?:at|around|by|after|before|until)\s+\d{1,2}\b(?!\s*(?:%|percent|years?|yrs?|days?|weeks?|months?|minutes?|mins?|dollars?|bucks))/gi;
const ROUTINE =
  /\b(?:every|each|most)\s+(?:morning|mornings|night|nights|evening|evenings|afternoon|afternoons|day|days|weekday|weekdays|weekend|weekends|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\bnightly\b/gi;

function digitCount(s: string): number {
  let n = 0;
  for (const ch of s) if (ch >= "0" && ch <= "9") n++;
  return n;
}

function collect(
  text: string,
  pattern: RegExp,
  code: SafetyCode,
  level: SafetyLevel,
): SafetyIssue[] {
  const issues: SafetyIssue[] = [];
  for (const m of text.matchAll(pattern)) {
    issues.push({ level, code, message: MESSAGES[code], match: m[0].trim() });
  }
  return issues;
}

/** Every issue in one piece of text. The editor runs this on each field before saving. */
export function checkText(text: string): SafetyReport {
  const issues: SafetyIssue[] = [];

  for (const m of text.matchAll(PHONE_CANDIDATE)) {
    const digits = digitCount(m[0]);
    if (digits >= 10 && digits <= 15) {
      issues.push({ level: "block", code: "phone", message: MESSAGES.phone, match: m[0].trim() });
    }
  }

  issues.push(
    ...collect(text, STREET_ADDRESS, "street_address", "warn"),
    ...collect(text, CORNER_OF, "street_address", "warn"),
    ...collect(text, CLOCK_TIME, "time_of_day", "warn"),
    ...collect(text, AT_HOUR, "time_of_day", "warn"),
    ...collect(text, ROUTINE, "routine", "warn"),
  );

  return { canSave: !issues.some((i) => i.level === "block"), issues };
}
