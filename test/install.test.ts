import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  dispose = made.dispose;
  env = {
    DB: db,
    EMAIL: {
      send: (m: { text: string }) => {
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    } as unknown as SendEmail,
  };
});
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  cookie = "";
  for (const t of ["members", "sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
});
function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.66" });
  if (cookie) h.set("Cookie", cookie);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
async function signIn(email: string): Promise<void> {
  cookie = "";
  sent = [];
  await req("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

/** Width and height from a PNG's IHDR chunk. */
function pngSize(b: Uint8Array): [number, number] {
  expect([...b.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const v = new DataView(b.buffer, b.byteOffset);
  return [v.getUint32(16), v.getUint32(20)];
}

describe("installing the app", () => {
  it("serves a manifest per profile that opens on its Home tab", async () => {
    const res = await req("/demo/manifest.webmanifest");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("application/manifest+json; charset=utf-8");
    const m = await res.json<Record<string, unknown>>();
    expect(m).toMatchObject({
      id: "/demo/home",
      name: "Sam & Pepper's support team",
      short_name: "Sam's team",
      start_url: "/demo/home",
      scope: "/demo/",
      display: "standalone",
    });
    const icons = m.icons as { src: string; sizes: string; purpose: string }[];
    expect(icons.map((i) => `${i.sizes} ${i.purpose}`)).toEqual([
      "192x192 any",
      "512x512 any",
      "512x512 maskable",
    ]);
    for (const i of icons) expect(i.src.startsWith("/demo/icon-")).toBe(true);
  });

  it("serves real PNG icons at the sizes it promises", async () => {
    for (const size of [180, 192, 512]) {
      const res = await req(`/demo/icon-${String(size)}.png`);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toBe("image/png");
      expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual([size, size]);
    }
    expect((await req("/demo/icon-64.png")).status).toBe(404);
    expect((await req("/nobody-here/manifest.webmanifest")).status).toBe(404);
  });

  it("signed-in pages link the manifest and icon; the CSP allows it", async () => {
    const signin = await req("/demo/signin");
    const html = await signin.text();
    expect(html).toContain('<link rel="manifest" href="manifest.webmanifest">');
    expect(html).toContain('<link rel="apple-touch-icon" href="icon-180.png">');
    expect(signin.headers.get("Content-Security-Policy")).toContain("manifest-src 'self'");
    // The public page is for visitors, not an app to install.
    expect(await (await req("/demo")).text()).not.toContain('rel="manifest"');
  });

  it("the owner's Home and a member's Team page explain how to install", async () => {
    await signIn("sam@example.org");
    const home = await (await req("/demo/home")).text();
    expect(home).toContain('<details class="box install" id="install">');
    expect(home).toContain("Add to Home Screen");
    expect(home).toContain("Install app");
    // Not repeated on the owner's Team page.
    expect(await (await req("/demo/team")).text()).not.toContain('id="install"');

    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Ins0000000000000', 'demo-profile', 'ins@example.org', 'Ins', 'active', 1)",
      )
      .run();
    await signIn("ins@example.org");
    expect(cookie).not.toBe("");
    expect(await (await req("/demo/team")).text()).toContain('id="install"');
    // The app's start page sends a member to their Team page.
    expect((await req("/demo/home")).headers.get("Location")).toBe("/demo/team");
  });

  it("serves a tab icon at /favicon.ico, so browsers stop getting a 404", async () => {
    const res = await req("/favicon.ico");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/png");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(pngSize(new Uint8Array(await res.arrayBuffer()))).toEqual([32, 32]);
    expect((await req("/favicon.ico", {})).status).toBe(405);
  });

  it("pages outside a profile don't point at a manifest or icon that isn't there", async () => {
    const html = await (await req("/start?invite=nope")).text();
    expect(html).toContain("This invite link doesn't work");
    expect(html).not.toContain('rel="manifest"');
    expect(html).not.toContain('rel="apple-touch-icon"');
  });
});
