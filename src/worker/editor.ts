/**
 * The owner's Needs and Profile tabs: loading what's stored, reading the form, saving only what
 * changed, and drawing the page. The rules themselves (what's allowed, what counts as a change)
 * are pure functions in core/editor.ts.
 */

import { randomToken } from "../core/auth.js";
import {
  type FieldIssue,
  type LinkInput,
  type NeedInput,
  type ProfileInput,
  type StoredLink,
  type StoredNeed,
  cleanLink,
  cleanNeed,
  contentChanged,
  keptLinks,
  keptNeeds,
  linkChanged,
  linkField,
  needField,
  warningKey,
} from "../core/editor.js";
import { type RawHtml, html } from "../core/html.js";
import { LINK_RULES, type LinkKind, isLinkKind } from "../core/links.js";
import { NEED_KINDS, type NeedKind, isNeedKind } from "../core/needs.js";
import { page, titled } from "./layout.js";

export interface EditorData {
  profileId: string;
  slug: string;
  displayName: string;
  profile: ProfileInput;
  stored: StoredNeed[];
  storedLinks: StoredLink[];
}

export async function loadEditor(db: D1Database, slug: string): Promise<EditorData | null> {
  const p = await db
    .prepare("SELECT id, slug, display_name, intro, cant_use FROM profiles WHERE slug = ?")
    .bind(slug)
    .first<{
      id: string;
      slug: string;
      display_name: string;
      intro: string;
      cant_use: string | null;
    }>();
  if (p === null) return null;
  const rows = await db
    .prepare(
      "SELECT id, kind, label, note, active, action_label, action_url, updated_on, done_on FROM needs WHERE profile_id = ? ORDER BY position, rowid",
    )
    .bind(p.id)
    .all<{
      id: string;
      kind: string;
      label: string;
      note: string | null;
      active: number;
      action_label: string | null;
      action_url: string | null;
      updated_on: string;
      done_on: string | null;
    }>();
  return {
    profileId: p.id,
    slug: p.slug,
    displayName: p.display_name,
    profile: { intro: p.intro, cantUse: p.cant_use ?? "" },
    stored: rows.results.map((r) => ({
      id: r.id,
      kind: isNeedKind(r.kind) ? r.kind : "other",
      label: r.label,
      note: r.note,
      active: r.active === 1,
      actionLabel: r.action_label,
      actionUrl: r.action_url,
      updatedOn: r.updated_on,
      doneOn: r.done_on,
    })),
    storedLinks: (
      await db
        .prepare(
          "SELECT id, kind, label, url FROM links WHERE profile_id = ? ORDER BY position, rowid",
        )
        .bind(p.id)
        .all<{ id: string; kind: string; label: string; url: string }>()
    ).results.map((r) => ({
      id: r.id,
      kind: isLinkKind(r.kind) ? r.kind : "other",
      label: r.label,
      url: r.url,
    })),
  };
}

export function linkInputsFromStored(stored: readonly StoredLink[]): LinkInput[] {
  return [
    ...stored.map((l) => ({ id: l.id, kind: l.kind, label: l.label, url: l.url, remove: false })),
    { id: null, kind: "", label: "", url: "", remove: false },
  ];
}

export function inputsFromStored(stored: readonly StoredNeed[]): NeedInput[] {
  return [
    ...stored.map((s) => ({
      id: s.id,
      kind: s.kind,
      label: s.label,
      note: s.note ?? "",
      active: s.active,
      actionLabel: s.actionLabel ?? "",
      actionUrl: s.actionUrl ?? "",
      remove: false,
      done: s.doneOn !== null,
    })),
    emptyNeed(),
  ];
}

function emptyNeed(): NeedInput {
  return {
    id: null,
    kind: "",
    label: "",
    note: "",
    active: true,
    actionLabel: "",
    actionUrl: "",
    remove: false,
    done: false,
  };
}

function field(form: FormData, name: string): string {
  const v = form.get(name);
  return typeof v === "string" ? v.replace(/\r\n/g, "\n") : "";
}

/**
 * Reads the submitted form. Only ids that belong to this profile are accepted
 * (a forged id is ignored), in the order they were submitted; needs missing
 * from the form keep their stored values.
 */
export function parseEditorForm(
  form: FormData,
  stored: readonly StoredNeed[],
  storedLinks: readonly StoredLink[] = [],
): {
  profile: ProfileInput;
  needs: NeedInput[];
  links: LinkInput[];
  op: string;
  confirmKey: string;
} {
  const known = new Map(stored.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const needs: NeedInput[] = [];
  for (const raw of form.getAll("ids")) {
    if (typeof raw !== "string" || !known.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    const p = `need:${raw}:`;
    needs.push({
      id: raw,
      kind: field(form, `${p}kind`),
      label: field(form, `${p}label`),
      note: field(form, `${p}note`),
      active: form.get(`${p}active`) === "1",
      actionLabel: field(form, `${p}action-label`),
      actionUrl: field(form, `${p}action-url`),
      remove: form.get(`${p}remove`) === "1",
      done: form.get(`${p}done`) === "1",
    });
  }
  for (const s of stored) {
    if (!seen.has(s.id)) needs.push(...inputsFromStored([s]).slice(0, 1));
  }
  needs.push({
    id: null,
    kind: field(form, "need:new:kind"),
    label: field(form, "need:new:label"),
    note: field(form, "need:new:note"),
    active: form.get("need:new:active") === "1",
    actionLabel: field(form, "need:new:action-label"),
    actionUrl: field(form, "need:new:action-url"),
    remove: false,
    done: false,
  });
  return {
    profile: { intro: field(form, "intro"), cantUse: field(form, "cant-use") },
    needs,
    links: parseLinks(form, storedLinks),
    op: field(form, "op") || "save",
    confirmKey: field(form, "confirm"),
  };
}

/** Same rules as needs: only this profile's link ids, in submitted order; missing ones keep stored values. */
function parseLinks(form: FormData, stored: readonly StoredLink[]): LinkInput[] {
  const known = new Set(stored.map((l) => l.id));
  const seen = new Set<string>();
  const links: LinkInput[] = [];
  for (const raw of form.getAll("link-ids")) {
    if (typeof raw !== "string" || !known.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    const p = `link:${raw}:`;
    links.push({
      id: raw,
      kind: field(form, `${p}kind`),
      label: field(form, `${p}label`),
      url: field(form, `${p}url`),
      remove: form.get(`${p}remove`) === "1",
    });
  }
  for (const l of stored) {
    if (!seen.has(l.id))
      links.push({ id: l.id, kind: l.kind, label: l.label, url: l.url, remove: false });
  }
  links.push({
    id: null,
    kind: field(form, "link:new:kind"),
    label: field(form, "link:new:label"),
    url: field(form, "link:new:url"),
    remove: false,
  });
  return links;
}

/** Writes everything in one batch. Returns false when nothing changed. */
export async function saveEditor(
  db: D1Database,
  data: EditorData,
  profile: ProfileInput,
  needs: readonly NeedInput[],
  today: string,
  links: readonly LinkInput[] = linkInputsFromStored(data.storedLinks),
): Promise<boolean> {
  const stored = new Map(data.stored.map((s) => [s.id, s]));
  const kept = keptNeeds(needs);
  const statements: D1PreparedStatement[] = [];
  let changed =
    profile.intro.trim() !== data.profile.intro || profile.cantUse.trim() !== data.profile.cantUse;

  for (const n of needs) {
    if (n.id !== null && n.remove && stored.has(n.id)) {
      statements.push(
        db.prepare("DELETE FROM needs WHERE id = ? AND profile_id = ?").bind(n.id, data.profileId),
      );
      changed = true;
    }
  }
  const storedOrder = data.stored.map((s) => s.id).filter((id) => kept.some((k) => k.id === id));
  const keptOrder = kept.filter((k) => k.id !== null).map((k) => k.id);
  if (storedOrder.join("|") !== keptOrder.join("|")) changed = true;

  kept.forEach((n, i) => {
    const c = cleanNeed(n);
    const s = n.id === null ? undefined : stored.get(n.id);
    if (s === undefined) {
      statements.push(
        db
          .prepare(
            "INSERT INTO needs (id, profile_id, kind, label, note, position, active, updated_on, action_label, action_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
          )
          .bind(
            `n-${randomToken().slice(0, 16)}`,
            data.profileId,
            c.kind,
            c.label,
            c.note,
            i + 1,
            c.active ? 1 : 0,
            today,
            c.actionLabel,
            c.actionUrl,
          ),
      );
      changed = true;
      return;
    }
    const contentMoved = contentChanged(s, n);
    if (contentMoved) changed = true;
    statements.push(
      db
        .prepare(
          "UPDATE needs SET kind = ?, label = ?, note = ?, position = ?, active = ?, updated_on = ?, action_label = ?, action_url = ?, done_on = ? WHERE id = ? AND profile_id = ?",
        )
        .bind(
          c.kind,
          c.label,
          c.note,
          i + 1,
          c.active ? 1 : 0,
          contentMoved ? today : s.updatedOn,
          c.actionLabel,
          c.actionUrl,
          // Keep the original "done" date while it stays done; clear it if reopened.
          n.done ? (s.doneOn ?? today) : null,
          s.id,
          data.profileId,
        ),
    );
  });

  // Links: delete removed, then rewrite positions; a changed or reordered link counts as a change.
  const storedLinks = new Map(data.storedLinks.map((l) => [l.id, l]));
  for (const l of links) {
    if (l.id !== null && l.remove && storedLinks.has(l.id)) {
      statements.push(
        db.prepare("DELETE FROM links WHERE id = ? AND profile_id = ?").bind(l.id, data.profileId),
      );
      changed = true;
    }
  }
  const keptL = keptLinks(links);
  const storedLinkOrder = data.storedLinks
    .map((l) => l.id)
    .filter((id) => keptL.some((k) => k.id === id));
  if (
    storedLinkOrder.join("|") !==
    keptL
      .filter((k) => k.id !== null)
      .map((k) => k.id)
      .join("|")
  )
    changed = true;
  keptL.forEach((l, i) => {
    const c = cleanLink(l);
    const s = l.id === null ? undefined : storedLinks.get(l.id);
    if (s === undefined) {
      statements.push(
        db
          .prepare(
            "INSERT INTO links (id, profile_id, kind, label, url, position) VALUES (?, ?, ?, ?, ?, ?)",
          )
          .bind(`l-${randomToken().slice(0, 16)}`, data.profileId, c.kind, c.label, c.url, i + 1),
      );
      changed = true;
      return;
    }
    if (linkChanged(s, l)) changed = true;
    statements.push(
      db
        .prepare(
          "UPDATE links SET kind = ?, label = ?, url = ?, position = ? WHERE id = ? AND profile_id = ?",
        )
        .bind(c.kind, c.label, c.url, i + 1, s.id, data.profileId),
    );
  });

  if (!changed) return false;
  statements.push(
    db
      .prepare("UPDATE profiles SET intro = ?, cant_use = ?, updated_at = ? WHERE id = ?")
      .bind(
        profile.intro.trim(),
        profile.cantUse.trim() === "" ? null : profile.cantUse.trim(),
        today,
        data.profileId,
      ),
  );
  await db.batch(statements);
  return true;
}

const KIND_LABELS: Record<NeedKind, string> = {
  housing: "Housing",
  work: "Work",
  mail: "Mail",
  food: "Food",
  showers: "Showers",
  power_wifi: "Power and wifi",
  workspace: "A place to work",
  other: "Other",
};

function issuesFor(issues: readonly FieldIssue[], fieldId: string): FieldIssue[] {
  return issues.filter((i) => i.field === fieldId);
}

/** A label, the control, and any message tied to it for screen readers. */
function control(
  issues: readonly FieldIssue[],
  id: string,
  label: string,
  input: (attrs: RawHtml) => RawHtml,
): RawHtml {
  const mine = issuesFor(issues, id);
  const hasError = mine.some((i) => i.level === "error");
  const attrs = html`id="${id}"${mine.length > 0 ? html` aria-describedby="${`${id}-msg`}"` : null}${
    hasError ? html` aria-invalid="true"` : null
  }`;
  return html`<div class="field"><label for="${id}">${label}</label>${input(attrs)}${
    mine.length === 0
      ? null
      : html`<p class="msg" id="${`${id}-msg`}">${mine.map(
          (i) =>
            html`<span class="${i.level}"><strong>${i.level === "error" ? "Fix: " : "Check: "}</strong>${i.message}</span>`,
        )}</p>`
  }</div>`;
}

function needFieldset(
  n: NeedInput,
  index: number,
  count: number,
  issues: readonly FieldIssue[],
  claimedBy: string | undefined,
): RawHtml {
  const isNew = n.id === null;
  const name = (f: string) => `need:${n.id ?? "new"}:${f}`;
  const fid = (f: string) => needField(n.id, f);
  const shortLabel = n.label.trim() === "" ? `need ${String(index + 1)}` : n.label.trim();
  const kindOptions = [
    html`<option value=""${n.kind === "" ? html` selected` : null}>Choose…</option>`,
    ...NEED_KINDS.map(
      (k) =>
        html`<option value="${k}"${n.kind === k ? html` selected` : null}>${KIND_LABELS[k]}</option>`,
    ),
  ];
  const actionOpen =
    n.actionLabel !== "" ||
    n.actionUrl !== "" ||
    issues.some((i) => i.field === fid("action-url") || i.field === fid("action-label"));
  return html`<fieldset class="need">
<legend>${isNew ? "Add a need" : html`${String(index + 1)}. ${n.label.trim() === "" ? "Need" : n.label.trim()}${n.active ? null : " (hidden)"}`}</legend>
${isNew ? null : html`<input type="hidden" name="ids" value="${n.id ?? ""}">`}
${control(issues, fid("label"), "Label", (a) => html`<input ${a} name="${name("label")}" value="${n.label}" maxlength="120" autocomplete="off">`)}
${control(issues, fid("kind"), "Kind", (a) => html`<select ${a} name="${name("kind")}">${kindOptions}</select>`)}
${control(issues, fid("note"), "Note (optional)", (a) => html`<textarea ${a} name="${name("note")}" rows="3">${n.note}</textarea>`)}
<div class="check"><input type="checkbox" id="${fid("active")}" name="${name("active")}" value="1"${n.active ? html` checked` : null}><label for="${fid("active")}">Show on my page</label></div>
${isNew ? null : html`<div class="check"><input type="checkbox" id="${fid("done")}" name="${name("done")}" value="1"${n.done ? html` checked` : null}${claimedBy === undefined ? null : html` aria-describedby="${fid("claim")}"`}><label for="${fid("done")}">Met: show "Done, thank you!"</label></div>`}
${claimedBy === undefined || isNew ? null : html`<p class="meta" id="${fid("claim")}"><strong>${claimedBy}</strong> is on it (support team). Marking this met sends ${claimedBy} a thank-you card.</p>`}
<details${actionOpen ? html` open` : null}><summary>Button (optional)</summary>
${control(issues, fid("action-label"), "Button text", (a) => html`<input ${a} name="${name("action-label")}" value="${n.actionLabel}" maxlength="80">`)}
${control(issues, fid("action-url"), "Button link (https://…)", (a) => html`<input ${a} name="${name("action-url")}" value="${n.actionUrl}" type="url" inputmode="url">`)}
</details>
${
  isNew
    ? null
    : html`<div class="row">${
        index > 0
          ? html`<button type="submit" name="op" value="${`up:${n.id ?? ""}`}" aria-label="${`Move up: ${shortLabel}`}"><span aria-hidden="true">↑ </span>Move up</button>`
          : null
      }${
        index < count - 1
          ? html`<button type="submit" name="op" value="${`down:${n.id ?? ""}`}" aria-label="${`Move down: ${shortLabel}`}"><span aria-hidden="true">↓ </span>Move down</button>`
          : null
      }</div>
<div class="check"><input type="checkbox" id="${fid("remove")}" name="${name("remove")}" value="1"${n.remove ? html` checked` : null}><label for="${fid("remove")}">Remove this need when I save</label></div>`
}
</fieldset>`;
}

const LINK_LABELS: Record<LinkKind, string> = {
  venmo: "Venmo",
  stripe: "Stripe (card)",
  gofundme: "GoFundMe",
  cashapp: "Cash App",
  resume: "Resume",
  portfolio: "Portfolio",
  other: "Other",
};

function linkFieldset(
  l: LinkInput,
  index: number,
  count: number,
  issues: readonly FieldIssue[],
): RawHtml {
  const isNew = l.id === null;
  const name = (f: string) => `link:${l.id ?? "new"}:${f}`;
  const fid = (f: string) => linkField(l.id, f);
  const shortLabel = l.label.trim() === "" ? `link ${String(index + 1)}` : l.label.trim();
  const options = [
    html`<option value=""${l.kind === "" ? html` selected` : null}>Choose…</option>`,
    ...(Object.keys(LINK_RULES) as LinkKind[]).map(
      (k) =>
        html`<option value="${k}"${l.kind === k ? html` selected` : null}>${LINK_LABELS[k]}</option>`,
    ),
  ];
  return html`<fieldset class="need">
<legend>${isNew ? "Add a link" : html`Link ${String(index + 1)}: ${l.label.trim() === "" ? "untitled" : l.label.trim()}`}</legend>
${isNew ? null : html`<input type="hidden" name="link-ids" value="${l.id ?? ""}">`}
${control(issues, fid("kind"), "Type", (a) => html`<select ${a} name="${name("kind")}">${options}</select>`)}
${control(issues, fid("label"), "Button text", (a) => html`<input ${a} name="${name("label")}" value="${l.label}" maxlength="80" autocomplete="off">`)}
${control(issues, fid("url"), "Link (https://…)", (a) => html`<input ${a} name="${name("url")}" value="${l.url}" type="url" inputmode="url" autocomplete="off">`)}
${
  isNew
    ? null
    : html`<div class="row">${
        index > 0
          ? html`<button type="submit" name="op" value="${`link-up:${l.id ?? ""}`}" aria-label="${`Move up: ${shortLabel}`}"><span aria-hidden="true">↑ </span>Move up</button>`
          : null
      }${
        index < count - 1
          ? html`<button type="submit" name="op" value="${`link-down:${l.id ?? ""}`}" aria-label="${`Move down: ${shortLabel}`}"><span aria-hidden="true">↓ </span>Move down</button>`
          : null
      }</div>
<div class="check"><input type="checkbox" id="${fid("remove")}" name="${name("remove")}" value="1"${l.remove ? html` checked` : null}><label for="${fid("remove")}">Remove this link when I save</label></div>`
}
</fieldset>`;
}

export type EditorSection = "needs" | "about";

/** Which page an editor issue belongs on. */
export function issueSection(field: string): EditorSection {
  return field.startsWith("need") ? "needs" : "about";
}

/**
 * The owner's editing pages. "needs" (the Needs tab, /:slug/edit) has the needs;
 * "about" (the Profile tab, /:slug/about) has the intro, the can't-take line and
 * the links. Each form only carries its own fields; the server keeps the rest.
 */
export function renderEditor(opts: {
  slug: string;
  displayName: string;
  section?: EditorSection;
  profile: ProfileInput;
  needs: readonly NeedInput[];
  links?: readonly LinkInput[];
  /** Extra boxes after the form (the Needs page's "Say thank you"). */
  team?: RawHtml;
  /** A box above the form (the Profile page's avatar picker). */
  top?: RawHtml;
  /** A box on the page (like "Say thank you") came back with mistakes, so the title says so. */
  hasError?: boolean;
  /** need id → name of the support team member who claimed it. */
  claims?: ReadonlyMap<string, string>;
  issues: readonly FieldIssue[];
  saved: boolean;
  notice?: string | null;
  nav?: RawHtml | null;
}): string {
  const { slug, profile, needs, issues } = opts;
  const section = opts.section ?? "needs";
  const errors = issues.filter((i) => i.level === "error");
  const warnings = issues.filter((i) => i.level === "warning");
  const existing = needs.filter((n) => n.id !== null);
  const links = opts.links ?? [];
  const existingLinks = links.filter((l) => l.id !== null);
  const newLink = links.find((l) => l.id === null) ?? {
    id: null,
    kind: "",
    label: "",
    url: "",
    remove: false,
  };
  const action = section === "needs" ? `/${slug}/edit` : `/${slug}/about`;
  const title = section === "needs" ? "Your needs" : "Your profile";

  const summary =
    issues.length === 0
      ? opts.saved
        ? html`<p class="notice" role="status">Saved. Your page shows the changes within about a minute.${opts.notice === null || opts.notice === undefined ? null : html` ${opts.notice}`}</p>`
        : null
      : html`<div class="notice" role="alert" tabindex="-1" id="problems">
<h2>${errors.length > 0 ? "Not saved yet: please fix these" : "Please check before saving"}</h2>
<ul>${issues.map((i) => html`<li><a href="${`#${i.field}`}">${i.level === "error" ? "Fix: " : "Check: "}${i.message}</a></li>`)}</ul>
${
  errors.length === 0 && warnings.length > 0
    ? html`<p>These can tell people where or when to find you. If that's what you mean, save anyway.</p>`
    : null
}</div>`;
  const saveLabel = errors.length === 0 && warnings.length > 0 ? "Save anyway" : "Save";

  const needsForm = html`<h2 id="needs">What helps right now</h2>
<p class="meta">Most needed first. Only needs you change get today's date.</p>
${existing.map((n, i) => needFieldset(n, i, existing.length, issues, n.id === null ? undefined : opts.claims?.get(n.id)))}
${needFieldset(needs.find((n) => n.id === null) ?? { id: null, kind: "", label: "", note: "", active: true, actionLabel: "", actionUrl: "", remove: false, done: false }, existing.length, existing.length + 1, issues, undefined)}`;

  const aboutForm = html`<h2 id="about">About you</h2>
${control(issues, "intro", "Intro", (a) => html`<textarea ${a} name="intro" rows="5">${profile.intro}</textarea>`)}
${control(issues, "cant-use", "What I can't take right now (optional)", (a) => html`<textarea ${a} name="cant-use" rows="3">${profile.cantUse}</textarea>`)}
<button type="submit" name="op" value="save" class="primary">${saveLabel}</button>
<h2 id="links">Links</h2>
<p class="meta">Venmo, Stripe, GoFundMe and Cash App show under Give; resume and portfolio under Help me find work. Payment links must be the real site.</p>
${existingLinks.map((l, i) => linkFieldset(l, i, existingLinks.length, issues))}
${linkFieldset(newLink, existingLinks.length, existingLinks.length + 1, issues)}`;

  return page(
    titled(title, errors.length > 0 || opts.hasError === true),
    html`<h1>${title}</h1>
<p><a href="${`/${slug}`}">View your page (/${slug})</a>${section === "about" ? html` · <a href="${`/${slug}/card`}">Print QR cards</a>` : null}</p>
${summary}
${opts.top ?? null}
<form method="post" action="${action}" novalidate>
<button type="submit" name="op" value="save" class="visually-hidden" tabindex="-1" aria-hidden="true">Save</button>
<input type="hidden" name="section" value="${section}">
${section === "needs" ? needsForm : aboutForm}
${errors.length === 0 && warnings.length > 0 ? html`<input type="hidden" name="confirm" value="${warningKey(issues)}">` : null}
<button type="submit" name="op" value="save" class="primary">${saveLabel}</button>
</form>
${opts.team ?? null}
<form method="post" action="${`/${slug}/signout`}"><button type="submit">Sign out</button> <button type="submit" name="all" value="1">Sign out on all devices</button></form>`,
    opts.nav ?? null,
  );
}
