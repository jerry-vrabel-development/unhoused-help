/**
 * Résumé uploads: a PDF the page owner wants people who can help with work to see.
 *
 * The file is stored as uploaded. Rewriting a PDF to strip its metadata takes a full PDF
 * library and more time than a Worker request has, so instead the upload form tells the
 * owner to remove personal details first, and the file is served so it can't run anything
 * on this site (see serveResume in worker/resume.ts).
 */

export const RESUME_LIMITS = { bytes: 2 * 1024 * 1024 } as const;

export type ResumeCheck = { ok: true } | { ok: false; reason: "empty" | "too-big" | "not-pdf" };

/** Whether the bytes are a PDF we'll store. It doesn't remove anything from the file (see above). */
export function checkPdf(bytes: Uint8Array): ResumeCheck {
  if (bytes.length === 0) return { ok: false, reason: "empty" };
  if (bytes.length > RESUME_LIMITS.bytes) return { ok: false, reason: "too-big" };
  // "%PDF-" at the start, and the end-of-file marker near the end (a truncated or
  // disguised file fails one or the other).
  const head = String.fromCharCode(...bytes.subarray(0, 5));
  const tail = String.fromCharCode(...bytes.subarray(Math.max(0, bytes.length - 1024)));
  if (head !== "%PDF-" || !tail.includes("%%EOF")) return { ok: false, reason: "not-pdf" };
  return { ok: true };
}
