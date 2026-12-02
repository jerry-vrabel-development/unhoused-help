import { type RawHtml, html } from "../core/html.js";

/** The signed-in tabs. The current tab is marked in words for screen readers and by weight, underline and border, never color alone. */

export type OwnerTab = "home" | "needs" | "team" | "messages" | "resources" | "about";
export type MemberTab = "team" | "messages" | "resources" | "page";

interface Tab {
  key: string;
  href: string;
  icon: string;
  label: string;
  count?: number;
}

function tabs(label: string, items: readonly Tab[], current: string): RawHtml {
  return html`<nav class="tabs" aria-label="${label}"><ul>${items.map(
    (t) =>
      html`<li><a href="${t.href}"${t.key === current ? html` aria-current="page"` : null}><span class="icon" aria-hidden="true">${t.icon}</span><span>${t.label}${
        t.count !== undefined && t.count > 0
          ? html`<span class="count"><span class="visually-hidden">, </span>${String(t.count)}<span class="visually-hidden"> new</span></span>`
          : null
      }</span></a></li>`,
  )}</ul></nav>`;
}

/** The owner's tabs. `teamCount`: things on the Team tab waiting for them; `unread`: new private messages. */
export function ownerNav(slug: string, current: OwnerTab, teamCount = 0, unread = 0): RawHtml {
  return tabs(
    "Your pages",
    [
      { key: "home", href: `/${slug}/home`, icon: "🏠", label: "Home" },
      { key: "needs", href: `/${slug}/edit`, icon: "📝", label: "Needs" },
      { key: "team", href: `/${slug}/team`, icon: "🤝", label: "Team", count: teamCount },
      { key: "messages", href: `/${slug}/messages`, icon: "✉️", label: "Messages", count: unread },
      { key: "resources", href: `/${slug}/resources`, icon: "🧭", label: "Help" },
      { key: "about", href: `/${slug}/about`, icon: "👤", label: "Profile" },
    ],
    current,
  );
}

/** A support team member's tabs. */
export function memberNav(
  slug: string,
  ownerName: string,
  current: MemberTab,
  unread = 0,
): RawHtml {
  return tabs(
    "Support team pages",
    [
      { key: "team", href: `/${slug}/team`, icon: "🤝", label: "Team" },
      { key: "messages", href: `/${slug}/messages`, icon: "✉️", label: "Messages", count: unread },
      { key: "resources", href: `/${slug}/resources`, icon: "🧭", label: "Help" },
      { key: "page", href: `/${slug}`, icon: "📄", label: `${ownerName}'s page` },
    ],
    current,
  );
}
