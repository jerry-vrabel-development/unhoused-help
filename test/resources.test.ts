import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RESOURCE_CATEGORIES, parseResourceRow, telHref } from "../src/core/resources.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

describe("resource rules", () => {
  it("makes tel: links only for real phone numbers", () => {
    expect(telHref("311")).toBe("tel:311");
    expect(telHref("773-262-2297")).toBe("tel:+17732622297");
    expect(telHref("1 (877) 424-3838")).toBe("tel:+18774243838");
    expect(telHref("call us")).toBeNull();
    expect(telHref("12345")).toBeNull();
  });

  it("drops rows that aren't safe to show", () => {
    const ok = {
      id: "r-x",
      category: "food",
      name: "N",
      description: "D",
      address: null,
      phone: "311",
      url: "https://example.org",
      source_url: "https://example.org/src",
      checked_on: "2026-12-02",
    };
    expect(parseResourceRow(ok)).toMatchObject({ id: "r-x", category: "food" });
    expect(parseResourceRow({ ...ok, url: "http://example.org" })).toBeNull();
    expect(parseResourceRow({ ...ok, url: "javascript:alert(1)" })).toBeNull();
    expect(parseResourceRow({ ...ok, source_url: "not a url" })).toBeNull();
    expect(parseResourceRow({ ...ok, category: "casino" })).toBeNull();
    expect(parseResourceRow({ ...ok, phone: "ask at the desk" })).toBeNull();
    expect(parseResourceRow({ ...ok, checked_on: "yesterday" })).toBeNull();
    expect(parseResourceRow({ ...ok, name: "" })).toBeNull();
  });
});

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
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.77" });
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

describe("the starting list (migration 0011)", () => {
  it("every entry is valid, so none is silently dropped from the page", async () => {
    const rows = (await db.prepare("SELECT * FROM resources").all()).results;
    expect(rows.length).toBeGreaterThanOrEqual(14);
    for (const row of rows) expect(parseResourceRow(row), String(row.id)).not.toBeNull();
    // Every kind of help has at least one entry.
    for (const c of RESOURCE_CATEGORIES) {
      expect(
        rows.some((r) => r.category === c),
        c,
      ).toBe(true);
    }
  });
});

describe("mental health and crisis (migration 0016)", () => {
  it("rebuilt the table keeping every earlier entry, and still refuses unknown kinds", async () => {
    const ids = (await db.prepare("SELECT id FROM resources").all<{ id: string }>()).results.map(
      (r) => r.id,
    );
    for (const id of ["r-311", "r-warming", "r-nshss", "r-dropin"]) expect(ids).toContain(id);
    for (const id of ["r-988", "r-vcl", "r-nami", "r-warmline", "r-cdph-north", "r-trilogy"]) {
      expect(ids).toContain(id);
    }
    await expect(
      db
        .prepare(
          "INSERT INTO resources (id, category, name, description, url, source_url, checked_on, position) VALUES ('r-bad', 'casino', 'x', 'x', 'https://example.org', 'https://example.org', '2026-12-02', 1)",
        )
        .run(),
    ).rejects.toThrow(/CHECK/);
    const index = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'resources_order'")
      .first();
    expect(index).not.toBeNull();
  });

  it("comes first on the page, with 988 as a one-tap call", async () => {
    const page = await (await req("/demo/resources")).text();
    expect(page).toContain('<h2 id="mental_health">Mental health and crisis</h2>');
    expect(page.indexOf('id="mental_health"')).toBeLessThan(page.indexOf('id="shelter"'));
    expect(page).toContain(
      '<a href="tel:988">Call 988<span class="visually-hidden">: 988 Suicide &amp; Crisis Lifeline</span></a>',
    );
    expect(page).toContain('href="tel:+18336264244"');
    expect(page).toContain("text 838255");
  });
});

describe("the Local help page", () => {
  it("is public, grouped by kind of help, with call links and sources", async () => {
    const res = await req("/demo/resources");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const page = await res.text();
    expect(page).toContain("<h1>Local help</h1>");
    expect(page).toContain('<h2 id="shelter">Shelter and warmth</h2>');
    expect(page).toContain('<h2 id="pets">For pets</h2>');
    expect(page).toContain(
      '<a href="tel:311">Call 311<span class="visually-hidden">: Call 311 for shelter</span></a>',
    );
    expect(page).toContain('href="tel:+18774243838"');
    expect(page).toContain("Hours change often, so call or check the link before you go.");
    expect(page).toMatch(/Checked <time datetime="2026-12-02">/);
    expect(page).not.toContain('<nav class="tabs"');
    expect(page).toContain(`<a href="/demo">Back to Sam &amp; Pepper's page</a>`);
    // Shelter comes before food, in the order the page lists them.
    expect(page.indexOf('id="shelter"')).toBeLessThan(page.indexOf('id="food"'));
  });

  it("is linked from every public page", async () => {
    expect(await (await req("/demo")).text()).toContain('<a href="/demo/resources">See local help');
  });

  it("escapes what's stored and hides inactive or broken entries", async () => {
    await db.batch([
      db.prepare(
        "INSERT INTO resources (id, category, name, description, url, source_url, checked_on, position) VALUES ('r-t1', 'food', '<b>Bold</b>', 'x', 'https://example.org', 'https://example.org', '2026-12-02', 99)",
      ),
      db.prepare(
        "INSERT INTO resources (id, category, name, description, url, source_url, checked_on, position, active) VALUES ('r-t2', 'food', 'Closed place', 'x', 'https://example.org', 'https://example.org', '2026-12-02', 98, 0)",
      ),
      db.prepare(
        "INSERT INTO resources (id, category, name, description, url, source_url, checked_on, position) VALUES ('r-t3', 'food', 'Bad link', 'x', 'javascript:alert(1)', 'https://example.org', '2026-12-02', 97)",
      ),
    ]);
    const page = await (await req("/demo/resources")).text();
    expect(page).toContain("&lt;b&gt;Bold&lt;/b&gt;");
    expect(page).not.toContain("Closed place");
    expect(page).not.toContain("Bad link");
    expect(page).not.toContain("javascript:");
    await db.prepare("DELETE FROM resources WHERE id LIKE 'r-t%'").run();
  });

  it("signed in, it shows your tabs (Help current) and isn't cached", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/resources");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const page = await res.text();
    expect(page).toContain('<a href="/demo/resources" aria-current="page">');
    expect(page).toContain('href="/demo/home"');
  });

  it("members see their own tabs", async () => {
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Maria00000000000', 'demo-profile', 'maria@example.org', 'Maria', 'active', 1)",
      )
      .run();
    await signIn("maria@example.org");
    const page = await (await req("/demo/resources")).text();
    expect(page).toContain('<nav class="tabs" aria-label="Support team pages">');
    expect(page).toContain('<a href="/demo/resources" aria-current="page">');
    expect(page).not.toContain('href="/demo/home"');
  });

  it("404s for an unknown person and refuses posts", async () => {
    expect((await req("/nobody-here/resources")).status).toBe(404);
    expect((await req("/demo/resources", { x: "y" })).status).toBe(405);
  });
});
