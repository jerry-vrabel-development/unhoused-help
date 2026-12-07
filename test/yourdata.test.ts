import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let photos: R2Bucket;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  photos = made.photos;
  dispose = made.dispose;
  env = {
    DB: db,
    PHOTOS: photos,
    EMAIL: {
      send: (m: { text: string }) => {
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    } as unknown as SendEmail,
  };
  // A second page, which must never be touched by the first one's export or delete.
  await db.batch([
    db.prepare(
      "INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other-profile', 'other', 'Other', 'Hi', 'Uptown, Chicago', 'other@example.org', 'other-owner@example.org', '2026-12-01', '2026-12-01')",
    ),
    db.prepare(
      "INSERT INTO needs (id, profile_id, kind, label, position, updated_on) VALUES ('n-other', 'other-profile', 'food', 'Other need', 1, '2026-12-01')",
    ),
    db.prepare(
      "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Oth0000000000000', 'other-profile', 'oth@example.org', 'Oth', 'active', 1)",
    ),
  ]);
});
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  cookie = "";
  for (const t of ["sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
});
function req(path: string, form?: Record<string, string>, site = "same-origin") {
  const h = new Headers({ "Sec-Fetch-Site": site, "CF-Connecting-IP": "192.0.2.44" });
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
const count = async (table: string, profileId: string) =>
  (
    await db
      .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE profile_id = ?`)
      .bind(profileId)
      .first<{ n: number }>()
  )?.n ?? -1;

describe("the privacy page", () => {
  it("is public and says what's kept, for how long, and who can see it", async () => {
    const res = await req("/privacy");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const page = await res.text();
    expect(page).toContain("<h1>Privacy</h1>");
    for (const fact of [
      "visitors get no cookies",
      "Other team members see your name, never your email",
      "deleted after 30 days",
      "expire after 15 minutes",
      "up to 2 days",
      "Whoever runs the site can technically read what",
      "Delete your page",
      "kept as long as the page exists",
    ]) {
      expect(page, fact).toContain(fact);
    }
    expect((await req("/privacy", {})).status).toBe(405);
  });

  it("is linked before anyone gives an email, and from every public page", async () => {
    expect(await (await req("/demo")).text()).toContain('<a href="/privacy">Privacy</a>');
    expect(await (await req("/demo/join")).text()).toContain('href="/privacy"');
    expect(await (await req("/demo/signin")).text()).toContain('href="/privacy"');
  });
});

describe("your data", () => {
  it("only the signed-in owner can open it, from this site", async () => {
    expect((await req("/demo/data")).headers.get("Location")).toBe("/demo/signin");
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Mem0000000000000', 'demo-profile', 'mem@example.org', 'Mem', 'active', 1) ON CONFLICT DO NOTHING",
      )
      .run();
    await signIn("mem@example.org");
    expect((await req("/demo/data")).headers.get("Location")).toBe("/demo/team");
    expect(
      (await req("/demo/data", { op: "delete", confirm: "demo" })).headers.get("Location"),
    ).toBe("/demo/team");
    await signIn("sam@example.org");
    expect((await req("/demo/data", { op: "delete", confirm: "demo" }, "cross-site")).status).toBe(
      403,
    );
    expect(await count("needs", "demo-profile")).toBeGreaterThan(0);
    const home = await (await req("/demo/home")).text();
    expect(home).toContain('href="/demo/data"');
    const page = await (await req("/demo/data")).text();
    expect(page).toContain("<h1>Your data</h1>");
    expect(page).toContain("This can't be undone.");
    expect(page).toContain('<label for="confirm-slug">');
  });

  it("downloads everything as a file, with no secrets and nothing from other pages", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/data", { op: "download" });
    expect(res.headers.get("Content-Type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("Content-Disposition")).toMatch(
      /^attachment; filename="unhoused-help-demo-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const text = await res.text();
    const data = JSON.parse(text) as Record<string, unknown>;
    expect(Object.keys(data)).toEqual([
      "exported_at",
      "about",
      "profile",
      "needs",
      "links",
      "team",
      "team_messages",
      "private_messages",
      "thank_you_cards",
      "claims",
    ]);
    expect((data.profile as { slug: string }).slug).toBe("demo");
    expect((data.needs as unknown[]).length).toBeGreaterThan(0);
    expect(text).toContain("mem@example.org");
    for (const secret of [
      "token_hash",
      "unsub_token",
      "photo_key",
      "Other need",
      "oth@example.org",
    ]) {
      expect(text, secret).not.toContain(secret);
    }
  });

  it("a wrong confirmation deletes nothing and says why", async () => {
    await signIn("sam@example.org");
    for (const confirm of ["", "dem", "demo2", "other"]) {
      const res = await req("/demo/data", { op: "delete", confirm });
      expect(res.status, confirm).toBe(400);
    }
    const page = await (await req("/demo/data", { op: "delete", confirm: "nope" })).text();
    expect(page).toContain("That didn&#39;t match. Type demo exactly to delete your page.");
    expect(page).toContain('aria-describedby="delete-error"');
    expect(await count("needs", "demo-profile")).toBeGreaterThan(0);
  });

  it("deletes the page and everything in it, signs everyone out, and leaves other pages alone", async () => {
    await signIn("sam@example.org");
    // A photo, so we can see the file go too.
    const form = new FormData();
    form.set("op", "photo");
    form.set("alt", "Sam");
    form.set("photo", new File([readFileSync("test/fixtures/plain.jpg")], "p.jpg"));
    await handle(
      new Request(`${ORIGIN}/demo/about`, {
        method: "POST",
        body: form,
        headers: { "Sec-Fetch-Site": "same-origin", Cookie: cookie },
      }),
      env,
    );
    expect((await photos.list()).objects).toHaveLength(1);
    await db.batch([
      db.prepare(
        "INSERT INTO messages (id, profile_id, member_id, kind, body, created_at) VALUES ('p-del', 'demo-profile', NULL, 'message', 'hi', 1)",
      ),
      db.prepare(
        "INSERT INTO direct_messages (id, profile_id, member_id, from_owner, body, created_at) VALUES ('d-del', 'demo-profile', 'm-Mem0000000000000', 1, 'hi', 1)",
      ),
    ]);
    const memberCookie = cookie;
    const res = await req("/demo/data", { op: "delete", confirm: " Demo " });
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(await res.text()).toContain("Your page has been deleted");

    for (const t of [
      "profiles",
      "needs",
      "links",
      "members",
      "sessions",
      "login_tokens",
      "messages",
      "direct_messages",
      "thanks",
      "claims",
    ]) {
      const n =
        t === "profiles"
          ? ((
              await db
                .prepare("SELECT COUNT(*) AS n FROM profiles WHERE id = 'demo-profile'")
                .first<{ n: number }>()
            )?.n ?? -1)
          : await count(t, "demo-profile");
      expect(n, t).toBe(0);
    }
    expect((await photos.list()).objects).toHaveLength(0);
    cookie = "";
    expect((await req("/demo")).status).toBe(404);
    cookie = memberCookie;
    expect((await req("/demo/home")).status).toBe(404);
    // The other page is untouched.
    expect(await count("needs", "other-profile")).toBe(1);
    expect(await count("members", "other-profile")).toBe(1);
    expect((await req("/other")).status).toBe(200);
  });
});
