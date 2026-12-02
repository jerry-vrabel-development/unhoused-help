/** The shared directory of local help. Pure rules, used by the page and the data checks. */

export const RESOURCE_CATEGORIES = [
  "mental_health",
  "shelter",
  "food",
  "pets",
  "mail_id",
  "work",
  "veterans",
] as const;
export type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];

export const CATEGORY_LABELS: Readonly<Record<ResourceCategory, string>> = {
  mental_health: "Mental health and crisis",
  shelter: "Shelter and warmth",
  food: "Food",
  pets: "For pets",
  mail_id: "Mail, ID and getting online",
  work: "Work",
  veterans: "Veterans",
};

export function isResourceCategory(v: unknown): v is ResourceCategory {
  return typeof v === "string" && (RESOURCE_CATEGORIES as readonly string[]).includes(v);
}

export interface Resource {
  id: string;
  category: ResourceCategory;
  name: string;
  description: string;
  address: string | null;
  /** An organization's published public line, like "311" or "877-424-3838". */
  phone: string | null;
  url: string;
  sourceUrl: string;
  /** Date only, 'YYYY-MM-DD'. */
  checkedOn: string;
}

/** Digits for a tel: link. "311" stays "311"; "773-262-2297" becomes "+17732622297". */
export function telHref(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  if (/^\d{3}$/.test(digits)) return `tel:${digits}`;
  if (/^\d{10}$/.test(digits)) return `tel:+1${digits}`;
  if (/^1\d{10}$/.test(digits)) return `tel:+${digits}`;
  return null;
}

function isHttps(v: unknown): v is string {
  if (typeof v !== "string") return false;
  try {
    return new URL(v).protocol === "https:";
  } catch {
    return false;
  }
}

/** A database row as a Resource, or null if anything about it is off (it then isn't shown). */
export function parseResourceRow(row: Record<string, unknown>): Resource | null {
  const s = (k: string) => (typeof row[k] === "string" && row[k] !== "" ? row[k] : null);
  const id = s("id");
  const name = s("name");
  const description = s("description");
  const checkedOn = s("checked_on");
  const phone = s("phone");
  if (
    id === null ||
    name === null ||
    description === null ||
    checkedOn === null ||
    !/^\d{4}-\d{2}-\d{2}$/.test(checkedOn) ||
    !isResourceCategory(row.category) ||
    !isHttps(row.url) ||
    !isHttps(row.source_url) ||
    (phone !== null && telHref(phone) === null)
  ) {
    return null;
  }
  return {
    id,
    category: row.category,
    name,
    description,
    address: s("address"),
    phone,
    url: row.url,
    sourceUrl: row.source_url,
    checkedOn,
  };
}
