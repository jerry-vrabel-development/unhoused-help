import { readFileSync } from "node:fs";
/**
 * Accessibility scan: renders every page through the real worker (with a real local D1), then
 * checks each one in Chromium with axe-core against WCAG 2.0, 2.1 and 2.2 A and AA, on a small
 * phone and a laptop, in light and dark mode. Any violation fails (exit code 1).
 *
 *   npm run test:a11y
 *
 * Needs Chromium: `npx playwright install chromium` once, or set CHROME_PATH to a local Chrome.
 * axe checks what a tool can check (contrast, names, labels, structure, ARIA, target size…);
 * it can't judge everything WCAG asks, so this complements, not replaces, testing by people.
 */
import { AxeBuilder } from "@axe-core/playwright";
import { chromium } from "playwright";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "../test/helpers/db.js";
import { createInvite } from "../src/worker/start.js";

const ORIGIN = "https://unhoused-help.app";
const MARIA = "m-Maria00000000000";

type Page = { name: string; html: string };

async function collectPages(): Promise<{ pages: Page[]; dispose: () => Promise<void> }> {
  const { db, photos, dispose } = await makeDb();
  const sent: { text: string }[] = [];
  const env = {
    DB: db,
    PHOTOS: photos,
    EMAIL: {
      send: (m: { text: string }) => {
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    },
  } as unknown as Env;
  let cookie = "";
  const req = (path: string, form?: Record<string, string>) => {
    const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "203.0.113.50" });
    if (cookie) h.set("Cookie", cookie);
    return handle(
      new Request(
        `${ORIGIN}${path}`,
        form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
      ),
      env,
    );
  };
  const pages: Page[] = [];
  const grab = async (name: string, path: string, form?: Record<string, string>) => {
    const res = await req(path, form);
    if (!(res.headers.get("Content-Type") ?? "").startsWith("text/html")) {
      throw new Error(`${name}: expected HTML from ${path}, got ${String(res.status)}`);
    }
    pages.push({ name, html: await res.text() });
  };
  const signIn = async (email: string) => {
    cookie = "";
    await req("/demo/signin", { email });
    const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1];
    if (token === undefined) throw new Error(`no sign-in link for ${email}`);
    const res = await req("/demo/signin", { token });
    cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  };

  // A realistic team: one member, one pending request, a claim, posts, a private message.
  await db.batch([
    db.prepare(
      `INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('${MARIA}', 'demo-profile', 'maria@example.org', 'Maria', 'active', 1)`,
    ),
    db.prepare(
      "INSERT INTO members (id, profile_id, email, display_name, help_note, status, created_at) VALUES ('m-Pat0000000000000', 'demo-profile', 'pat@example.org', 'Pat', 'I can do laundry runs.', 'pending', 2)",
    ),
  ]);

  // Signed out.
  await grab("landing", "/");
  await grab("landing, a name that can't be a page", "/?name=%3Cnope%3E");
  await grab("not found", "/nobody-here");
  await grab("public page", "/demo");
  await grab("QR card sheet", "/demo/card");
  await grab("local help", "/demo/resources");
  await grab("join form", "/demo/join");
  await grab("join form with errors", "/demo/join", { name: "", email: "nope" });
  await grab("sign-in", "/demo/signin");
  await grab("sign-in, bad email", "/demo/signin", { email: "nope" });
  await grab("sign-in confirm", `/demo/signin?token=${"a".repeat(43)}`);
  await grab("not found", "/nobody-here");
  await grab("stop emails, bad link", "/demo/unsubscribe?t=short");

  // A member claims a need and writes privately.
  await signIn("maria@example.org");
  await req("/demo/team", { op: "claim:demo-n4" });
  await req("/demo/team", {
    op: "post",
    body: "I can bring dog food Saturday. https://example.org",
  });
  await req("/demo/messages", { op: "send", body: "Do you need a coat?" });

  // The owner.
  await signIn("sam@example.org");
  await req("/demo/team", { op: "post", body: "Interview Thursday!", update: "1" });
  const unsub = /\/demo\/unsubscribe\?t=[A-Za-z0-9_-]{43}/.exec(sent.at(-1)?.text ?? "")?.[0];
  if (unsub !== undefined) {
    const saved = cookie;
    cookie = "";
    await grab("stop emails, confirm", unsub);
    await grab("stop emails, done", unsub, {});
    cookie = saved;
  }
  await grab("owner home", "/demo/home");
  await grab("owner needs", "/demo/edit");
  await grab("owner needs, blocked save", "/demo/edit", {
    section: "needs",
    op: "save",
    ids: "demo-n1",
    "need:demo-n1:label": "Housing",
    "need:demo-n1:kind": "housing",
    "need:demo-n1:note": "Call 312-555-0142",
    "need:demo-n1:active": "1",
  });
  await grab("owner profile", "/demo/about");
  await req("/demo/about", { op: "avatar", shape: "shield", color: "gold", symbol: "dog" });
  await grab("owner profile, avatar saved", "/demo/about?avatar=saved");
  {
    const saved = cookie;
    cookie = "";
    await grab("public page with avatar", "/demo");
    cookie = saved;
  }
  {
    // A photo, posted the way the browser sends it (multipart).
    const form = new FormData();
    form.set("op", "photo");
    form.set("alt", "Sam smiling, with Pepper");
    form.set("photo", new File([readFileSync("test/fixtures/gps.jpg")], "photo.jpg"));
    await handle(
      new Request(`${ORIGIN}/demo/about`, {
        method: "POST",
        body: form,
        headers: { "Sec-Fetch-Site": "same-origin", Cookie: cookie },
      }),
      env,
    );
    await grab("owner profile, photo saved", "/demo/about?photo=saved");
    await grab("owner profile, photo refused", "/demo/about?photo=alt-unsafe");
    const saved = cookie;
    cookie = "";
    await grab("public page with photo", "/demo");
    cookie = saved;
  }
  await grab("owner team", "/demo/team");
  await grab("owner team, warning", "/demo/team", { op: "post", body: "Meet at 7pm" });
  await grab("owner messages", "/demo/messages");
  await grab("your data", "/demo/data");
  await grab("your data, wrong confirmation", "/demo/data", { op: "delete", confirm: "nope" });
  await grab("privacy", "/privacy");
  await grab("share a need", "/demo/share?need=demo-n1");
  {
    const invite = await createInvite(db, Date.now());
    const saved = cookie;
    cookie = "";
    await grab("start: setup form", `/start?invite=${invite}`);
    await grab("start: form with mistakes", "/start", {
      invite,
      slug: "demo",
      displayName: "",
      area: "1234 N Clark St",
      intro: "",
      ownerEmail: "x",
      contactEmail: "",
    });
    await grab("start: invite not found", "/start?invite=nope");
    cookie = saved;
  }
  await grab("owner conversation", `/demo/messages?with=${MARIA}`);
  await req("/demo/team", { op: "met:demo-n4" });
  await req("/demo/thanks", {
    name: "Lee",
    email: "lee@example.org",
    need: "demo-n1",
    note: "Thank you!",
  });
  const card = await db
    .prepare("SELECT id FROM thanks WHERE member_id IS NULL")
    .first<{ id: string }>();
  if (card !== null) await grab("thank-you card page", `/t/${card.id}`);

  // The member again: a sealed card, then opened.
  await signIn("maria@example.org");
  await grab("member team, sealed card", "/demo/team");
  const sealed = await db
    .prepare(`SELECT id FROM thanks WHERE member_id = '${MARIA}'`)
    .first<{ id: string }>();
  if (sealed !== null) {
    await req("/demo/team", { op: `open-card:${sealed.id}` });
    await grab("member team, card opened", `/demo/team?card=${sealed.id}`);
  }
  await grab("member conversation", "/demo/messages");
  await grab("member conversation, warning", "/demo/messages", {
    op: "send",
    body: "My cell is 312-555-0142",
  });
  await grab("member local help", "/demo/resources");

  return { pages, dispose };
}

/** The one browser function the border check needs; this script isn't type-checked with the DOM. */
/** Pages allowed to scroll sideways, each with its reason. Keep this list empty if you can. */
const MAY_SCROLL_SIDEWAYS = new Set<string>([]);

/** The bits of the browser's document the reflow check uses (no DOM types in this script). */
interface BrowserDocument {
  documentElement: { clientWidth: number; scrollWidth: number };
  getElementById(id: string): object | null;
  querySelectorAll(selector: string): Iterable<{
    id: string;
    tagName: string;
    getAttribute?(name: string): string | null;
    getBoundingClientRect(): { right: number };
  }>;
}

interface BrowserStyle {
  getComputedStyle(el: unknown): { borderTopStyle: string };
}

const VIEWPORTS = [
  // 320 CSS px is where WCAG 1.4.10 (Reflow) is measured: a small phone, or a laptop at 400% zoom.
  { label: "phone", width: 320, height: 740 },
  { label: "laptop", width: 1280, height: 900 },
] as const;
const SCHEMES = ["light", "dark"] as const;

async function main(): Promise<void> {
  const { pages, dispose } = await collectPages();
  const browser = await chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  );
  let failures = 0;
  try {
    for (const p of pages) {
      for (const vp of VIEWPORTS) {
        for (const scheme of SCHEMES) {
          const context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            colorScheme: scheme,
            reducedMotion: "reduce",
            javaScriptEnabled: true, // axe runs as a script; our pages ship none.
          });
          const page = await context.newPage();
          await page.setContent(p.html, { waitUntil: "load" });
          const result = await new AxeBuilder({ page })
            .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
            .analyze();
          for (const v of result.violations) {
            failures++;
            console.error(`✗ ${p.name} [${vp.label}, ${scheme}] ${v.id}: ${v.help}`);
            for (const node of v.nodes.slice(0, 3)) {
              console.error(
                `    ${node.target.join(" ")}  ${node.failureSummary?.split("\n")[1] ?? ""}`,
              );
            }
          }
          // A field with a mistake gets a thick double border, so the cue isn't color alone and
          // doesn't rely on reading the message. axe can't check this; a stray CSS rule once hid it.
          const plainBorders: string[] = await page.$$eval(
            "[aria-invalid=true]",
            (els: { id: string; tagName: string }[]) =>
              els
                .filter(
                  (el) =>
                    (globalThis as unknown as BrowserStyle).getComputedStyle(el).borderTopStyle !==
                    "double",
                )
                .map((el) => el.id || el.tagName.toLowerCase()),
          );
          for (const id of plainBorders) {
            failures++;
            console.error(
              `✗ ${p.name} [${vp.label}, ${scheme}] #${id}: invalid field without a double border`,
            );
          }
          // Nothing may scroll sideways (WCAG 1.4.10). axe doesn't check this. Name the widest
          // culprit so the failure says where to look.
          const overflow: string | null = await page.evaluate(() => {
            const d = (globalThis as unknown as { document: BrowserDocument }).document;
            const width = d.documentElement.clientWidth;
            if (d.documentElement.scrollWidth <= width) return null;
            let worst = "";
            let right = 0;
            for (const el of d.querySelectorAll("body *")) {
              const r = el.getBoundingClientRect().right;
              if (r > right) {
                right = r;
                worst = el.id ? `#${el.id}` : el.tagName.toLowerCase();
              }
            }
            return `${worst} reaches ${String(Math.round(right))}px of ${String(width)}px`;
          });
          // Buttons and links in a <nav> are things people tap, often tired or on a cracked
          // screen: at least 44px tall. (WCAG's minimum is 24px; ours is higher on purpose.)
          const small: string[] = await page.$$eval(
            "button, nav a",
            (
              els: {
                tagName: string;
                textContent: string | null;
                getBoundingClientRect(): { height: number };
              }[],
            ) =>
              els
                .filter((el) => {
                  const h = el.getBoundingClientRect().height;
                  return h > 0 && h < 44;
                })
                .map(
                  (el) =>
                    `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" ${String(Math.round(el.getBoundingClientRect().height))}px`,
                ),
          );
          for (const s of small) {
            failures++;
            console.error(`✗ ${p.name} [${vp.label}, ${scheme}]: tap target under 44px: ${s}`);
          }
          // Every in-page link must land somewhere: error lists, jump links and the skip link all
          // point at ids, and a typo there fails silently for the person who taps it.
          const deadLinks: string[] = await page.evaluate(() => {
            const d = (globalThis as unknown as { document: BrowserDocument }).document;
            const dead: string[] = [];
            for (const a of d.querySelectorAll('a[href^="#"]')) {
              const target = (a.getAttribute?.("href") ?? "").slice(1);
              if (target !== "" && d.getElementById(decodeURIComponent(target)) === null)
                dead.push(target);
            }
            return dead;
          });
          for (const t of deadLinks) {
            failures++;
            console.error(
              `✗ ${p.name} [${vp.label}, ${scheme}]: link to #${t}, which isn't on the page`,
            );
          }
          // The card sheet is for printing: on paper it must be 8 cards at true size (3.5in × 2in
          // is 336 × 192 CSS px), whatever the screen shows.
          if (p.name === "QR card sheet") {
            await page.emulateMedia({ media: "print" });
            const sizes: string[] = await page.$$eval(
              ".card",
              (els: { getBoundingClientRect(): { width: number; height: number } }[]) =>
                els
                  .map((el) => el.getBoundingClientRect())
                  .filter((r) => r.width > 0)
                  .map((r) => `${String(Math.round(r.width))}x${String(Math.round(r.height))}`),
            );
            if (sizes.length !== 8 || sizes.some((size) => size !== "336x192")) {
              failures++;
              console.error(
                `✗ ${p.name} [${vp.label}, ${scheme}]: printed cards are ${sizes.join(", ") || "none"}, not 8 × 336x192`,
              );
            }
            await page.emulateMedia({ media: "screen" });
          }
          if (overflow !== null && !MAY_SCROLL_SIDEWAYS.has(p.name)) {
            failures++;
            console.error(`✗ ${p.name} [${vp.label}, ${scheme}]: scrolls sideways (${overflow})`);
          }
          await context.close();
        }
      }
    }
  } finally {
    await browser.close();
    await dispose();
  }
  const checks = pages.length * VIEWPORTS.length * SCHEMES.length;
  if (failures > 0) {
    console.error(`\n${String(failures)} accessibility problems in ${String(checks)} page checks.`);
    process.exit(1);
  }
  console.log(
    `✓ No accessibility problems found: ${String(pages.length)} pages × ${String(checks / pages.length)} views (${String(checks)} checks).`,
  );
}

await main();
