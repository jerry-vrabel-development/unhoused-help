/**
 * Building HTML safely. This file is the line between text people type and markup the browser
 * runs: every page is built with `html` below, which escapes whatever is put into it.
 *
 * Three rules for using it:
 * 1. Interpolate text as is: html`<p>${name}</p>`. `<`, `>`, `&` and quotes become harmless.
 * 2. Only the template's own literal text is not escaped (it's code we wrote). So write
 *    `doesn't` in the template, but expect `doesn&#39;t` when the same word comes from a value.
 * 3. Never pass text a person typed to `raw()`. It's for markup we built: our own CSS, SVG built
 *    from fixed lists, and the QR code (qrSvg escapes its own title). One `raw(userText)` is a
 *    script-injection hole.
 *
 * Escaping makes text safe inside element content and inside "double-quoted" attributes. It does
 * not make a URL safe: `javascript:` survives escaping. Links people enter go through
 * validateLink (core/links.ts), which allows https only.
 */

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape text for use in HTML element content or a double-quoted attribute. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ESCAPES[ch] ?? ch);
}

/** A private key, so only this module can make a RawHtml (a plain string never passes as one). */
const RAW = Symbol("raw-html");

/** Markup that's already safe: the result of `html`, or something wrapped in `raw()`. */
export interface RawHtml {
  readonly [RAW]: string;
}

/** Marks markup we built as already safe, so `html` inserts it as is. Never for typed text (rule 3 above). */
export function raw(html: string): RawHtml {
  return { [RAW]: html };
}

/** What may go inside ${…}: text (escaped), numbers, safe markup, lists of it, or nothing. */
type HtmlValue = string | number | RawHtml | readonly RawHtml[] | null | undefined | false;

function isRaw(value: unknown): value is RawHtml {
  return typeof value === "object" && value !== null && RAW in value;
}

function piece(value: HtmlValue): string {
  if (value === null || value === undefined || value === false) return "";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") return escapeHtml(value);
  if (isRaw(value)) return value[RAW];
  return value.map((v) => v[RAW]).join("");
}

/**
 * The tagged template every page is built with. Strings are escaped; RawHtml (including the result
 * of another `html`) is inserted as is; null, undefined and false print nothing, so
 * ${cond ? html`…` : null} works for optional parts.
 */
export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): RawHtml {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += piece(value) + (strings[i + 1] ?? "");
  });
  return raw(out);
}

/** The finished markup, to send as a response body. */
export function toString(value: RawHtml): string {
  return value[RAW];
}
