/**
 * The shapes of a page (profile, needs, links, photo) and how database rows become them. Links and
 * need buttons are checked again on the way out, so a bad row in the database can't put an unsafe
 * link on a page: the bad link is dropped and the rest still shows.
 */

import { type Avatar, parseAvatar } from "./avatar.js";
import { validateNeedAction } from "./actions.js";
import { toDateOnly } from "./dates.js";
import { type LinkKind, LINK_RULES, isLinkKind, validateLink } from "./links.js";
import { type NeedKind, isNeedKind } from "./needs.js";

export interface ProfilePhoto {
  /** Changes whenever the photo is replaced, so caches fetch the new one. */
  version: string;
  alt: string;
  width: number;
  height: number;
}

export interface Profile {
  id: string;
  slug: string;
  displayName: string;
  intro: string;
  area: string;
  contactEmail: string;
  /** Optional email for job-related contact only. */
  workEmail: string | null;
  /** Optional "What I can't take right now" note. */
  cantUse: string | null;
  /** Date only, 'YYYY-MM-DD'. */
  updatedOn: string;
  /** Build-your-own avatar, or null for none. */
  avatar?: Avatar | null;
  /** A photo, shown instead of the avatar. Its size is the upright size. */
  photo?: ProfilePhoto | null;
  /** A résumé PDF is uploaded (served at /<slug>/resume.pdf). */
  hasResume?: boolean;
}

export interface Need {
  /** The need's id, where it was loaded with one (for share links). */
  id?: string;
  kind: NeedKind;
  label: string;
  note: string | null;
  /** Date only, 'YYYY-MM-DD'. */
  updatedOn: string;
  /** Optional direct action, e.g. "View my resume". */
  action: { label: string; url: string } | null;
  /** Date the need was met, or null while it's still needed. */
  doneOn: string | null;
  /** True when someone on the support team has said "I've got this". Never says who. */
  claimed?: boolean;
}

export interface Link {
  kind: LinkKind;
  label: string;
  url: string;
}

/** Everything a public page shows. Needs and links are already in display order. */
export interface ProfileView {
  profile: Profile;
  needs: Need[];
  links: Link[];
}

type Row = Record<string, unknown>;

function str(row: Row, key: string): string | null {
  const v = row[key];
  return typeof v === "string" && v.trim() !== "" ? v : null;
}

/** Rows arrive from D1 as `unknown`; anything malformed is dropped, never shown. */
export function parseProfileRow(row: Row): Profile | null {
  const id = str(row, "id");
  const slug = str(row, "slug");
  const displayName = str(row, "display_name");
  const intro = str(row, "intro");
  const area = str(row, "area");
  const contactEmail = str(row, "contact_email");
  const updatedAt = str(row, "updated_at");
  const updatedOn = updatedAt === null ? null : toDateOnly(updatedAt);
  if (
    id === null ||
    slug === null ||
    displayName === null ||
    intro === null ||
    area === null ||
    contactEmail === null ||
    updatedOn === null
  ) {
    return null;
  }
  return {
    id,
    slug,
    displayName,
    intro,
    area,
    contactEmail,
    workEmail: str(row, "work_email"),
    cantUse: str(row, "cant_use"),
    updatedOn,
    avatar: parseAvatar(row.avatar),
    photo: parsePhotoColumns(row),
    hasResume: str(row, "resume_key") !== null,
  };
}

export function parseNeedRow(row: Row): Need | null {
  const kind = row.kind;
  const label = str(row, "label");
  const updated = str(row, "updated_on");
  const updatedOn = updated === null ? null : toDateOnly(updated);
  if (!isNeedKind(kind) || label === null || updatedOn === null) return null;
  // A bad action link is dropped; the need itself still shows.
  const checked = validateNeedAction(row.action_label, row.action_url);
  const action = checked.ok ? checked.action : null;
  const done = str(row, "done_on");
  const id = str(row, "id");
  return {
    ...(id === null ? {} : { id }),
    kind,
    label,
    note: str(row, "note"),
    updatedOn,
    action,
    doneOn: done === null ? null : toDateOnly(done),
    ...(row.claimed === 1 && done === null ? { claimed: true } : {}),
  };
}

/** Links are re-validated on the way out, so a bad row can't send donors somewhere unsafe. */
export function parseLinkRow(row: Row): Link | null {
  const kind = row.kind;
  const label = str(row, "label");
  if (!isLinkKind(kind) || label === null) return null;
  const checked = validateLink(kind, row.url);
  if (!checked.ok) return null;
  return { kind, label, url: checked.url };
}

/** Venmo, Cash App and the like, which the page lists under "Give". */
export function isPaymentLink(link: Link): boolean {
  return LINK_RULES[link.kind].payment;
}

/** The newest date anywhere on the page. */
export function lastUpdated(view: ProfileView): string {
  return [view.profile.updatedOn, ...view.needs.map((n) => n.updatedOn)].reduce((a, b) =>
    b > a ? b : a,
  );
}

/** The photo columns, or null unless every one of them is present and sensible. */
export function parsePhotoColumns(row: Row): ProfilePhoto | null {
  const key = str(row, "photo_key");
  const alt = str(row, "photo_alt");
  const width = row.photo_width;
  const height = row.photo_height;
  if (key === null || alt === null || typeof width !== "number" || typeof height !== "number") {
    return null;
  }
  if (width < 1 || height < 1) return null;
  return { version: key.slice(-8), alt, width, height };
}
