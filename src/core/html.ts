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

/**
 * Tagged template that escapes every interpolated string. Values wrapped in
 * `raw()` (already-built HTML from this module) pass through unchanged.
 */
const RAW = Symbol("raw-html");
export interface RawHtml {
  readonly [RAW]: string;
}

export function raw(html: string): RawHtml {
  return { [RAW]: html };
}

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

export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): RawHtml {
  let out = strings[0] ?? "";
  values.forEach((value, i) => {
    out += piece(value) + (strings[i + 1] ?? "");
  });
  return raw(out);
}

export function toString(value: RawHtml): string {
  return value[RAW];
}
