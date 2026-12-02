import { formatDate } from "../core/dates.js";
import { type RawHtml, html } from "../core/html.js";
import {
  CATEGORY_LABELS,
  RESOURCE_CATEGORIES,
  type Resource,
  parseResourceRow,
  telHref,
} from "../core/resources.js";
import { page } from "./layout.js";

/** The shared directory of local help, shown at /:slug/resources for every profile. */

export async function loadResources(db: D1Database): Promise<Resource[]> {
  const rows = await db
    .prepare("SELECT * FROM resources WHERE active = 1 ORDER BY category, position, rowid")
    .all();
  return rows.results.map(parseResourceRow).filter((r): r is Resource => r !== null);
}

function item(r: Resource): RawHtml {
  const tel = r.phone === null ? null : telHref(r.phone);
  return html`<li class="post" id="${r.id}">
<h3>${r.name}</h3>
<p>${r.description}</p>
${r.address === null ? null : html`<p class="meta">Address: ${r.address}</p>`}
<ul class="links">
${tel === null ? null : html`<li><a href="${tel}">Call ${r.phone ?? ""}<span class="visually-hidden">: ${r.name}</span></a></li>`}
<li><a href="${r.url}" rel="noopener noreferrer">More info<span class="visually-hidden">: ${r.name}</span><span aria-hidden="true"> →</span></a></li>
</ul>
<p class="meta">Checked <time datetime="${r.checkedOn}">${formatDate(r.checkedOn)}</time> (<a href="${r.sourceUrl}" rel="noopener noreferrer">source<span class="visually-hidden"> for ${r.name}</span></a>).</p>
</li>`;
}

export function renderResources(opts: {
  slug: string;
  displayName: string;
  resources: readonly Resource[];
  nav: RawHtml | null;
}): string {
  const groups = RESOURCE_CATEGORIES.map((c) => ({
    c,
    items: opts.resources.filter((r) => r.category === c),
  })).filter((g) => g.items.length > 0);
  return page(
    "Local help",
    html`<h1>Local help</h1>
<p>Help for people who are unhoused in Rogers Park and across Chicago. Free unless it says otherwise.</p>
<p class="notice">Hours change often, so call or check the link before you go. In an emergency, call 911.</p>
${
  groups.length === 0
    ? html`<p>Nothing listed yet.</p>`
    : html`<nav aria-label="Kinds of help"><ul class="members">${groups.map(
        (g) => html`<li><a href="${`#${g.c}`}">${CATEGORY_LABELS[g.c]}</a></li>`,
      )}</ul></nav>
${groups.map(
  (g) => html`<section aria-labelledby="${g.c}">
<h2 id="${g.c}">${CATEGORY_LABELS[g.c]}</h2>
<ol class="posts">${g.items.map(item)}</ol>
</section>`,
)}`
}
<p class="meta">Know something that should be here, or see something out of date? Email the person whose page sent you here.</p>
<p><a href="${`/${opts.slug}`}">Back to ${opts.displayName}'s page</a></p>`,
    opts.nav,
  );
}
