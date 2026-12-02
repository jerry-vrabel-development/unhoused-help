import { isEmail, normalizeEmail } from "./email.js";
import { LIMITS } from "./needs.js";
import { checkText } from "./safety.js";
import { validateSlug } from "./slug.js";

/** Setting up a new page from an invite: the form's rules, with no database or network. */

export const START_LIMITS = { area: 80 } as const;

export interface StartInput {
  slug: string;
  displayName: string;
  area: string;
  intro: string;
  ownerEmail: string;
  contactEmail: string;
}

export type StartField = keyof StartInput;

export type StartCheck =
  { ok: true; value: StartInput } | { ok: false; errors: { field: StartField; message: string }[] };

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Anything in the text that could say where or when to find someone, as a message, or null. */
function safetyProblem(text: string): string | null {
  const issue = checkText(text).issues[0];
  return issue === undefined ? null : `${issue.message} (“${issue.match}”)`;
}

export function checkStart(raw: StartInput): StartCheck {
  const errors: { field: StartField; message: string }[] = [];
  const displayName = oneLine(raw.displayName);
  const area = oneLine(raw.area);
  const intro = raw.intro.trim();
  const ownerEmail = normalizeEmail(raw.ownerEmail);
  const contactEmail = normalizeEmail(raw.contactEmail);

  const slug = validateSlug(raw.slug);
  if (!slug.ok) errors.push({ field: "slug", message: slug.reason });

  if (displayName === "") errors.push({ field: "displayName", message: "Add your name." });
  else if (displayName.length > LIMITS.displayName)
    errors.push({
      field: "displayName",
      message: `Keep it under ${String(LIMITS.displayName)} characters.`,
    });

  if (area === "") errors.push({ field: "area", message: "Add your neighborhood and city." });
  else if (area.length > START_LIMITS.area)
    errors.push({
      field: "area",
      message: `Keep it under ${String(START_LIMITS.area)} characters.`,
    });
  else {
    const problem = safetyProblem(area);
    if (problem !== null)
      errors.push({ field: "area", message: `Just the neighborhood, please. ${problem}` });
  }

  if (intro === "") errors.push({ field: "intro", message: "Write a sentence or two." });
  else if (intro.length > LIMITS.intro)
    errors.push({ field: "intro", message: `Keep it under ${String(LIMITS.intro)} characters.` });
  else {
    const problem = safetyProblem(intro);
    if (problem !== null) errors.push({ field: "intro", message: problem });
  }

  if (!isEmail(ownerEmail))
    errors.push({ field: "ownerEmail", message: "Enter an email you can open." });
  if (!isEmail(contactEmail))
    errors.push({ field: "contactEmail", message: "Enter the email people can write to." });

  if (errors.length > 0 || !slug.ok) return { ok: false, errors };
  return {
    ok: true,
    value: { slug: slug.slug, displayName, area, intro, ownerEmail, contactEmail },
  };
}
