import { type RawHtml, html } from "../core/html.js";
import { RESUME_LIMITS, checkPdf } from "../core/resume.js";
import { allow } from "./auth.js";

/** The optional résumé on the Profile tab. Stored in R2 next to photos. */

export const RESUME_UPLOADS_PER_DAY = 10;
const DAY = 24 * 60 * 60 * 1000;

export type ResumeResult = "saved" | "removed" | "empty" | "too-big" | "not-pdf" | "busy" | "off";

const NOTICES: Readonly<Record<ResumeResult, string>> = {
  saved: 'Résumé saved. It\'s under "Help me find work" on your page.',
  removed: "Résumé removed from your page.",
  empty: "Choose a PDF first.",
  "too-big": "That file is over 2 MB. Try saving the PDF smaller.",
  "not-pdf": "That file isn't a PDF we can read. Export or print your résumé to PDF and try again.",
  busy: "That's a lot of uploads today. Try again tomorrow.",
  off: "Résumé uploads aren't available right now.",
};

export function resumeNotice(param: string | null): string | null {
  return param !== null && Object.hasOwn(NOTICES, param) ? NOTICES[param as ResumeResult] : null;
}

export async function loadResumeKey(db: D1Database, profileId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT resume_key FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ resume_key: string | null }>();
  return row?.resume_key ?? null;
}

export async function saveResume(opts: {
  db: D1Database;
  files: R2Bucket | undefined;
  profileId: string;
  form: FormData;
  now: number;
}): Promise<ResumeResult> {
  const { db, files, profileId, form } = opts;
  if (files === undefined) return "off";
  const old = await loadResumeKey(db, profileId);
  if (form.get("op") === "resume-off") {
    await db.prepare("UPDATE profiles SET resume_key = NULL WHERE id = ?").bind(profileId).run();
    if (old !== null) await files.delete(old);
    return "removed";
  }
  const file = form.get("resume");
  if (file === null || typeof file === "string" || file.size === 0) return "empty";
  if (file.size > RESUME_LIMITS.bytes) return "too-big";
  const bytes = new Uint8Array(await file.arrayBuffer());
  const checked = checkPdf(bytes);
  if (!checked.ok) return checked.reason;
  if (!(await allow(db, `resume:${profileId}`, RESUME_UPLOADS_PER_DAY, DAY, opts.now)))
    return "busy";
  const key = `resumes/${profileId}/${crypto.randomUUID()}`;
  await files.put(key, bytes, { httpMetadata: { contentType: "application/pdf" } });
  await db.prepare("UPDATE profiles SET resume_key = ? WHERE id = ?").bind(key, profileId).run();
  if (old !== null) await files.delete(old);
  return "saved";
}

/**
 * The résumé itself. Served as a PDF and nothing else (nosniff), with no page scripts
 * allowed, and named for download. Browsers show PDFs in their own viewer, apart from
 * this site's pages.
 */
export async function serveResume(
  db: D1Database,
  files: R2Bucket | undefined,
  slug: string,
): Promise<Response | null> {
  if (files === undefined) return null;
  const row = await db
    .prepare("SELECT resume_key FROM profiles WHERE slug = ? AND status = 'active'")
    .bind(slug)
    .first<{ resume_key: string | null }>();
  if (row?.resume_key == null) return null;
  const object = await files.get(row.resume_key);
  if (object === null) return null;
  return new Response(object.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${slug}-resume.pdf"`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Strict-Transport-Security": "max-age=63072000; includeSubDomains; preload",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export function renderResumeBox(opts: {
  slug: string;
  hasResume: boolean;
  enabled: boolean;
  notice: string | null;
}): RawHtml {
  return html`<section aria-labelledby="resume-h" class="box" id="resume">
<h2 id="resume-h">Your résumé (optional)</h2>
${opts.notice === null ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
<p>${
    opts.hasResume
      ? html`On your page under "Help me find work": <a href="${`/${opts.slug}/resume.pdf`}">see your résumé</a>.`
      : html`Add a PDF and it shows under "Help me find work" on your page.`
  }</p>
<p class="warn" id="resume-warn"><strong>Before you upload:</strong> take out your phone number and home address. Anyone who sees your page can open it. Use an email for contact instead.</p>
${
  opts.enabled
    ? html`<form method="post" action="${`/${opts.slug}/about`}" enctype="multipart/form-data">
<label for="resume-file">Résumé (PDF, up to 2 MB)</label>
<input type="file" id="resume-file" name="resume" accept="application/pdf" aria-describedby="resume-warn">
<button type="submit" name="op" value="resume" class="primary">${opts.hasResume ? "Replace résumé" : "Add résumé"}</button>
${opts.hasResume ? html`<button type="submit" name="op" value="resume-off">Remove résumé from my page</button>` : null}
</form>`
    : html`<p class="meta">Résumé uploads aren't available right now.</p>`
}
</section>`;
}
