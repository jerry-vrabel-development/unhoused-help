import {
  AVATAR_COLORS,
  AVATAR_SHAPES,
  AVATAR_SYMBOLS,
  type Avatar,
  DEFAULT_AVATAR,
  avatarSvg,
  describeAvatar,
  formatAvatar,
  initialsOf,
  parseAvatar,
} from "../core/avatar.js";
import { type RawHtml, html } from "../core/html.js";

/** The avatar picker on the Profile tab: three groups of radio buttons, each with a preview and a name. */

export async function loadAvatar(db: D1Database, profileId: string): Promise<Avatar | null> {
  const row = await db
    .prepare("SELECT avatar FROM profiles WHERE id = ?")
    .bind(profileId)
    .first<{ avatar: string | null }>();
  return parseAvatar(row?.avatar ?? null);
}

/** Saves the picked avatar, or clears it. Unknown values change nothing. */
export async function saveAvatar(
  db: D1Database,
  profileId: string,
  form: FormData,
): Promise<"saved" | "removed" | "invalid"> {
  if (form.get("op") === "avatar-off") {
    await db.prepare("UPDATE profiles SET avatar = NULL WHERE id = ?").bind(profileId).run();
    return "removed";
  }
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const parsed = parseAvatar(`${field("shape")}|${field("color")}|${field("symbol")}`);
  if (parsed === null) return "invalid";
  await db
    .prepare("UPDATE profiles SET avatar = ? WHERE id = ?")
    .bind(formatAvatar(parsed), profileId)
    .run();
  return "saved";
}

function group<K extends string>(opts: {
  name: string;
  legend: string;
  keys: readonly K[];
  label: (k: K) => string;
  preview: (k: K) => Avatar;
  selected: K;
  initials: string;
}): RawHtml {
  return html`<fieldset class="choices"><legend>${opts.legend}</legend>${opts.keys.map(
    (k) =>
      html`<label class="choice"><input type="radio" name="${opts.name}" value="${k}"${k === opts.selected ? html` checked` : null}>${avatarSvg(opts.preview(k), { size: 40, initials: opts.initials })}<span>${opts.label(k)}</span></label>`,
  )}</fieldset>`;
}

export function renderAvatarPicker(opts: {
  slug: string;
  displayName: string;
  current: Avatar | null;
  notice: string | null;
  /** A photo is on the page, so the avatar isn't shown there right now. */
  photoShown?: boolean;
}): RawHtml {
  const a = opts.current ?? DEFAULT_AVATAR;
  const initials = initialsOf(opts.displayName);
  const shapes = Object.keys(AVATAR_SHAPES) as (keyof typeof AVATAR_SHAPES)[];
  const colors = Object.keys(AVATAR_COLORS) as (keyof typeof AVATAR_COLORS)[];
  const symbols = Object.keys(AVATAR_SYMBOLS) as (keyof typeof AVATAR_SYMBOLS)[];
  return html`<section aria-labelledby="avatar-h" class="box" id="avatar">
<h2 id="avatar-h">Your avatar</h2>
${opts.notice === null ? null : html`<p class="notice" role="status">${opts.notice}</p>`}
<div class="avatar-now">${avatarSvg(a, { size: 88, initials, label: `Preview: ${describeAvatar(a)}` })}
<p>${
    opts.photoShown === true
      ? html`Your photo shows on your page instead. Remove the photo to show your avatar.`
      : opts.current === null
        ? html`Not on your page yet. Pick one and save to show it.`
        : html`On your page now: ${describeAvatar(a)}.`
  }</p></div>
<p class="meta">An avatar instead of a photo means nobody can recognize you on the street from your page.</p>
<form method="post" action="${`/${opts.slug}/about`}">
${group({ name: "symbol", legend: "Symbol", keys: symbols, label: (k) => AVATAR_SYMBOLS[k].label, preview: (k) => ({ ...a, symbol: k }), selected: a.symbol, initials })}
${group({ name: "color", legend: "Color", keys: colors, label: (k) => AVATAR_COLORS[k].label, preview: (k) => ({ ...a, color: k }), selected: a.color, initials })}
${group({ name: "shape", legend: "Shape", keys: shapes, label: (k) => AVATAR_SHAPES[k].label, preview: (k) => ({ ...a, shape: k }), selected: a.shape, initials })}
<button type="submit" name="op" value="avatar" class="primary">Save avatar</button>
${opts.current === null ? null : html`<button type="submit" name="op" value="avatar-off">Remove avatar from my page</button>`}
</form>
</section>`;
}
