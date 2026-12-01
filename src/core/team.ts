import { isEmail, normalizeEmail } from "./email.js";

/** Support team join requests, as pure rules. */

export const TEAM_LIMITS = { name: 60, helpNote: 500 } as const;

export interface JoinInput {
  name: string;
  email: string;
  helpNote: string;
}

export type JoinCheck =
  | { ok: true; value: { name: string; email: string; helpNote: string | null } }
  | { ok: false; errors: { field: "name" | "email" | "help"; message: string }[] };

export function checkJoin(input: JoinInput): JoinCheck {
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = normalizeEmail(input.email);
  const helpNote = input.helpNote.trim();
  const errors: { field: "name" | "email" | "help"; message: string }[] = [];
  if (name === "") errors.push({ field: "name", message: "Add your name (a first name is fine)." });
  if (name.length > TEAM_LIMITS.name)
    errors.push({
      field: "name",
      message: `Keep your name under ${String(TEAM_LIMITS.name)} characters.`,
    });
  if (!isEmail(email))
    errors.push({ field: "email", message: "That doesn't look like an email address." });
  if (helpNote.length > TEAM_LIMITS.helpNote) {
    errors.push({
      field: "help",
      message: `Keep this under ${String(TEAM_LIMITS.helpNote)} characters.`,
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: { name, email, helpNote: helpNote === "" ? null : helpNote } };
}

/** The note the owner gets. Plain text; the requester's words are quoted, not interpreted. */
export function joinRequestEmail(opts: {
  to: string;
  displayName: string;
  requesterName: string;
  requesterEmail: string;
  helpNote: string | null;
  reviewUrl: string;
}): { to: string; subject: string; text: string } {
  return {
    to: opts.to,
    subject: `${opts.requesterName} asked to join your support team`,
    text: [
      `${opts.requesterName} (${opts.requesterEmail}) asked to join the support team for ${opts.displayName}.`,
      "",
      opts.helpNote === null
        ? "They didn't say how they'd like to help."
        : `How they'd like to help:\n${opts.helpNote}`,
      "",
      `Approve or decline: ${opts.reviewUrl}`,
      "",
      "Nobody joins until you approve. Declining deletes their details.",
    ].join("\n"),
  };
}
