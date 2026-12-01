import { validateNeedAction } from "./actions.js";
import { LIMITS, isNeedKind } from "./needs.js";
import { validateLink } from "./links.js";
import { checkText } from "./safety.js";
import { validateSlug } from "./slug.js";

/**
 * Reviews a profile's raw rows before they go live: the same rules the editor
 * will enforce, applied to content written by hand (a *.local.sql file).
 */

export interface ReviewFinding {
  level: "error" | "warning";
  where: string;
  message: string;
}

type Row = Record<string, unknown>;

const EMAIL = /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/i;

function text(row: Row, key: string): string {
  const v = row[key];
  return typeof v === "string" ? v : "";
}

function checkField(findings: ReviewFinding[], where: string, value: string, max?: number): void {
  if (max !== undefined && value.length > max) {
    findings.push({
      level: "error",
      where,
      message: `Too long: ${String(value.length)} of ${String(max)} characters.`,
    });
  }
  for (const issue of checkText(value).issues) {
    findings.push({
      level: issue.level === "block" ? "error" : "warning",
      where,
      message: `${issue.message} (found: "${issue.match}")`,
    });
  }
}

export function reviewProfile(
  profile: Row,
  needs: readonly Row[],
  links: readonly Row[],
): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  const slug = validateSlug(profile.slug);
  if (!slug.ok) findings.push({ level: "error", where: "slug", message: slug.reason });
  else if (slug.slug !== profile.slug) {
    findings.push({
      level: "error",
      where: "slug",
      message: `Use the lowercase form: ${slug.slug}`,
    });
  }

  checkField(findings, "display_name", text(profile, "display_name"), LIMITS.displayName);
  checkField(findings, "intro", text(profile, "intro"), LIMITS.intro);
  checkField(findings, "area", text(profile, "area"));
  checkField(findings, "cant_use", text(profile, "cant_use"));
  if (text(profile, "intro").trim() === "") {
    findings.push({ level: "error", where: "intro", message: "Write a short intro." });
  }

  for (const key of ["contact_email", "owner_email"]) {
    if (!EMAIL.test(text(profile, key))) {
      findings.push({ level: "error", where: key, message: "Not a valid email address." });
    }
  }
  const work = text(profile, "work_email");
  if (work !== "" && !EMAIL.test(work)) {
    findings.push({ level: "error", where: "work_email", message: "Not a valid email address." });
  }

  needs.forEach((need, i) => {
    const where = `need ${String(i + 1)} (${text(need, "label") || "no label"})`;
    if (!isNeedKind(need.kind)) {
      findings.push({ level: "error", where, message: `Unknown kind: ${String(need.kind)}` });
    }
    if (text(need, "label").trim() === "") {
      findings.push({ level: "error", where, message: "Missing label." });
    }
    checkField(findings, `${where} label`, text(need, "label"), LIMITS.needLabel);
    checkField(findings, `${where} note`, text(need, "note"), LIMITS.needNote);
    checkField(findings, `${where} button`, text(need, "action_label"), LIMITS.linkLabel);
    const action = validateNeedAction(need.action_label, need.action_url);
    if (!action.ok)
      findings.push({ level: "error", where: `${where} button`, message: action.reason });
  });

  links.forEach((link, i) => {
    const where = `link ${String(i + 1)} (${text(link, "label") || "no label"})`;
    const checked = validateLink(link.kind, link.url);
    if (!checked.ok) findings.push({ level: "error", where, message: checked.reason });
    checkField(findings, `${where} label`, text(link, "label"), LIMITS.linkLabel);
  });

  return findings;
}
