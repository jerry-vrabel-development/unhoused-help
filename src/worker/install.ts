import { type RawHtml, html } from "../core/html.js";
import { ownerFirstName } from "../core/thread.js";
import { ICON_32, ICON_180, ICON_192, ICON_512 } from "./icons.js";

/**
 * Installing the signed-in area as an app on a phone's home screen. No JavaScript: the
 * manifest and icons let the browser offer its own "Install app" / "Add to Home Screen".
 */

export const APP_THEME = "#0f766e";

export const ICONS: Readonly<Record<string, string>> = {
  "icon-180.png": ICON_180,
  "icon-192.png": ICON_192,
  "icon-512.png": ICON_512,
};

/** The browser-tab icon, served at /favicon.ico (as a PNG, which every current browser accepts). */
export function faviconBytes(): Uint8Array {
  return Uint8Array.from(atob(ICON_32), (c) => c.charCodeAt(0));
}

export function iconBytes(name: string): Uint8Array | null {
  if (!Object.hasOwn(ICONS, name)) return null;
  const b64 = ICONS[name] ?? "";
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

/** One app per profile. It opens on /slug/home: the owner's Home, or a member's Team page. */
export function manifest(slug: string, displayName: string): string {
  const first = ownerFirstName(displayName);
  return JSON.stringify({
    id: `/${slug}/home`,
    name: `${displayName}'s support team`,
    short_name: `${first}'s team`,
    description: `Needs, messages and the support team for ${displayName}.`,
    start_url: `/${slug}/home`,
    scope: `/${slug}/`,
    display: "standalone",
    background_color: "#ffffff",
    theme_color: APP_THEME,
    icons: [
      { src: `/${slug}/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `/${slug}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `/${slug}/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  });
}

/** The "how to install" box, folded away until opened. */
export function installBox(): RawHtml {
  return html`<details class="box install" id="install">
<summary>Put this app on your phone's home screen</summary>
<p>It opens straight to this page, like any other app. Nothing to download from an app store.</p>
<h3>Android (Chrome)</h3>
<ol><li>Tap the ⋮ menu at the top right.</li><li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li></ol>
<h3>iPhone (Safari)</h3>
<ol><li>Tap the Share button (a square with an arrow pointing up).</li><li>Scroll down and tap <strong>Add to Home Screen</strong>.</li></ol>
<p class="meta">On iPhone, links from email open in Safari, not in the app. To sign in inside the app, type the 6-digit code from the same email instead.</p>
</details>`;
}
