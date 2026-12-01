import { describe, expect, it } from "vitest";
import { escapeHtml, html, raw, toString } from "../src/core/html.js";

describe("escapeHtml", () => {
  it("escapes the five HTML-special characters", () => {
    expect(escapeHtml(`<a href="x" title='y'>&</a>`)).toBe(
      "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;",
    );
  });
  it("leaves plain text alone", () => {
    expect(escapeHtml("Housing that takes dogs")).toBe("Housing that takes dogs");
  });
});

describe("html template", () => {
  it("escapes strings, keeps numbers, nests raw pieces and skips empty values", () => {
    const inner = html`<i>${"<x>"}</i>`;
    const out = html`<p>${"a&b"} ${3} ${inner} ${[raw("<br>"), raw("<hr>")]} ${null}${undefined}${false}</p>`;
    expect(toString(out)).toBe("<p>a&amp;b 3 <i>&lt;x&gt;</i> <br><hr> </p>");
  });
});
