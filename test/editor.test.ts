import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
const OWNER = "sam@example.org";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let cookie: string;
const sent: { text: string }[] = [];

type NeedRow = {
  id: string;
  kind: string;
  label: string;
  note: string | null;
  position: number;
  active: number;
  updated_on: string;
  action_label: string | null;
  action_url: string | null;
};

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

async function req(path: string, init: RequestInit & { form?: [string, string][] } = {}) {
  const { form, ...rest } = init;
  const headers = new Headers(rest.headers);
  headers.set("Sec-Fetch-Site", headers.get("Sec-Fetch-Site") ?? "same-origin");
  if (cookie) headers.set("Cookie", cookie);
  return handle(
    new Request(`${ORIGIN}${path}`, {
      ...rest,
      headers,
      ...(form ? { method: "POST", body: new URLSearchParams(form) } : {}),
    }),
    env,
  );
}

async function signIn(): Promise<void> {
  cookie = "";
  await db.prepare("DELETE FROM rate_limits").run();
  await req("/demo/signin", { form: [["email", OWNER]] });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { form: [["token", token]] });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}

async function needs(): Promise<NeedRow[]> {
  return (
    await db
      .prepare("SELECT * FROM needs WHERE profile_id = 'demo-profile' ORDER BY position")
      .all<NeedRow>()
  ).results;
}

/** The whole editor form as the browser would submit it, from the stored rows, with overrides. */
async function formFor(
  over: Record<string, string> = {},
  drop: string[] = [],
): Promise<[string, string][]> {
  const p = await db
    .prepare("SELECT intro, cant_use FROM profiles WHERE id = 'demo-profile'")
    .first<{ intro: string; cant_use: string | null }>();
  const fields: [string, string][] = [];
  for (const n of await needs()) {
    fields.push(["ids", n.id]);
    fields.push([`need:${n.id}:label`, n.label]);
    fields.push([`need:${n.id}:kind`, n.kind]);
    fields.push([`need:${n.id}:note`, n.note ?? ""]);
    if (n.active) fields.push([`need:${n.id}:active`, "1"]);
    fields.push([`need:${n.id}:action-label`, n.action_label ?? ""]);
    fields.push([`need:${n.id}:action-url`, n.action_url ?? ""]);
  }
  fields.push(["need:new:label", ""], ["need:new:kind", ""], ["need:new:active", "1"]);
  const links = (
    await db
      .prepare(
        "SELECT id, kind, label, url FROM links WHERE profile_id = 'demo-profile' ORDER BY position",
      )
      .all<{ id: string; kind: string; label: string; url: string }>()
  ).results;
  for (const l of links) {
    fields.push(
      ["link-ids", l.id],
      [`link:${l.id}:kind`, l.kind],
      [`link:${l.id}:label`, l.label],
      [`link:${l.id}:url`, l.url],
    );
  }
  fields.push(["link:new:kind", ""], ["link:new:label", ""], ["link:new:url", ""]);
  fields.push(["intro", p?.intro ?? ""], ["cant-use", p?.cant_use ?? ""]);
  const out = fields
    .filter(([k]) => !drop.includes(k))
    .map(([k, v]): [string, string] => [k, k in over ? (over[k] ?? "") : v]);
  for (const [k, v] of Object.entries(over)) if (!out.some(([key]) => key === k)) out.push([k, v]);
  return out;
}

async function resetDemo(): Promise<void> {
  await db.prepare("DELETE FROM needs WHERE profile_id = 'demo-profile'").run();
  await db.prepare("DELETE FROM links WHERE profile_id = 'demo-profile'").run();
  const seed = (await import("node:fs")).readFileSync("seeds/demo.sql", "utf8");
  const { statements } = await import("./helpers/db.js");
  for (const s of statements(seed)) {
    if (/INSERT INTO needs|UPDATE needs|INSERT INTO links/.test(s)) await db.prepare(s).run();
  }
  await db.prepare("UPDATE needs SET updated_on = '2026-11-01'").run();
}

beforeEach(async () => {
  await resetDemo();
  await signIn();
});

describe("editor page", () => {
  it("shows every need, hidden ones marked, with move buttons and the add row", async () => {
    const res = await req("/demo/edit");
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<legend>1. Housing that takes dogs</legend>");
    expect(body).toContain("<legend>7. A place to work (hidden)</legend>");
    expect(body).toContain("<legend>Add a need</legend>");
    expect(body).not.toMatch(/value="up:demo-n1"/); // first can't move up
    expect(body).toMatch(/value="down:demo-n1" aria-label="Move down: Housing that takes dogs"/);
    expect(body).not.toMatch(/value="down:demo-n7"/); // last can't move down
    expect(body).not.toMatch(/<script/i);
  });

  it("the first submit button in the form is Save (so Enter in a field saves, never moves)", async () => {
    const body = await (await req("/demo/edit")).text();
    const form = body.slice(body.indexOf('<form method="post" action="/demo/edit"'));
    expect(/<button[^>]*name="op" value="([^"]+)"/.exec(form)?.[1]).toBe("save");
  });

  it("needs a session and a same-site post", async () => {
    const saved = cookie;
    cookie = "";
    expect((await req("/demo/edit")).headers.get("Location")).toBe("/demo/signin");
    expect((await req("/demo/edit", { form: await formFor() })).headers.get("Location")).toBe(
      "/demo/signin",
    );
    cookie = saved;
    const cross = await req("/demo/edit", {
      form: await formFor(),
      headers: { "Sec-Fetch-Site": "cross-site" },
    });
    expect(cross.status).toBe(403);
  });
});

describe("saving", () => {
  it("only needs whose content changed get a new date", async () => {
    const res = await req("/demo/edit", {
      form: await formFor({ "need:demo-n4:note": "Dog food helps too" }),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo/edit?saved=1");
    const rows = await needs();
    const food = rows.find((n) => n.id === "demo-n4");
    expect(food?.note).toBe("Dog food helps too");
    expect(food?.updated_on).not.toBe("2026-11-01");
    expect(rows.filter((n) => n.updated_on === "2026-11-01")).toHaveLength(6);
    const page = await (await req("/demo")).text();
    expect(page).toContain("Dog food helps too");
  });

  it("saving with no changes changes nothing", async () => {
    const before = await db
      .prepare("SELECT updated_at FROM profiles WHERE id = 'demo-profile'")
      .first();
    await req("/demo/edit", { form: await formFor() });
    expect((await needs()).every((n) => n.updated_on === "2026-11-01")).toBe(true);
    expect(
      await db.prepare("SELECT updated_at FROM profiles WHERE id = 'demo-profile'").first(),
    ).toEqual(before);
  });

  it("shows 'Saved' after saving", async () => {
    const body = await (await req("/demo/edit?saved=1")).text();
    expect(body).toContain("Saved. Your page shows the changes within about a minute.");
  });

  it("moving up reorders without changing dates and keeps other edits", async () => {
    const res = await req("/demo/edit", {
      form: [
        ...(await formFor({ "need:demo-n1:note": "Edited while moving" })),
        ["op", "up:demo-n3"],
      ],
    });
    expect(res.headers.get("Location")).toBe("/demo/edit");
    const rows = await needs();
    expect(rows.slice(0, 3).map((n) => n.id)).toEqual(["demo-n1", "demo-n3", "demo-n2"]);
    expect(rows.find((n) => n.id === "demo-n3")?.updated_on).toBe("2026-11-01");
    expect(rows.find((n) => n.id === "demo-n1")?.note).toBe("Edited while moving");
    expect(rows.map((n) => n.position)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });

  it("moving down works too", async () => {
    await req("/demo/edit", { form: [...(await formFor()), ["op", "down:demo-n1"]] });
    expect((await needs()).slice(0, 2).map((n) => n.id)).toEqual(["demo-n2", "demo-n1"]);
  });

  it("adds a new need at the end with today's date", async () => {
    await req("/demo/edit", {
      form: await formFor({
        "need:new:label": "Warm socks",
        "need:new:kind": "other",
        "need:new:note": "Size 11",
      }),
    });
    const rows = await needs();
    const last = rows.at(-1);
    expect(last).toMatchObject({
      label: "Warm socks",
      kind: "other",
      note: "Size 11",
      position: 8,
      active: 1,
    });
    expect(last?.id).toMatch(/^n-[A-Za-z0-9_-]{16}$/);
    expect(last?.updated_on).not.toBe("2026-11-01");
  });

  it("removes a need", async () => {
    await req("/demo/edit", { form: await formFor({ "need:demo-n5:remove": "1" }) });
    const rows = await needs();
    expect(rows.map((n) => n.id)).not.toContain("demo-n5");
    expect(rows.map((n) => n.position)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("hides and shows a need", async () => {
    await req("/demo/edit", { form: await formFor({}, ["need:demo-n2:active"]) });
    expect((await needs()).find((n) => n.id === "demo-n2")?.active).toBe(0);
    expect(await (await req("/demo")).text()).not.toContain('<span class="need-label">Work</span>');
  });

  it("updates the intro and the can't-take line, and clears it when emptied", async () => {
    await req("/demo/about", { form: await formFor({ intro: "New intro.", "cant-use": "" }) });
    const p = await db
      .prepare("SELECT intro, cant_use FROM profiles WHERE id = 'demo-profile'")
      .first<{ intro: string; cant_use: string | null }>();
    expect(p).toEqual({ intro: "New intro.", cant_use: null });
    await db
      .prepare("UPDATE profiles SET intro = ?, cant_use = ? WHERE id = 'demo-profile'")
      .bind(
        "I'm Sam. Pepper is my dog. We're unhoused and looking for a way back in. Here's what actually helps right now.",
        "Large items or furniture. I have no place to store them.",
      )
      .run();
  });

  it("sets and clears a need's button", async () => {
    await req("/demo/edit", {
      form: await formFor({
        "need:demo-n4:action-label": "Grocery card",
        "need:demo-n4:action-url": "https://example.org/card",
      }),
    });
    expect((await needs()).find((n) => n.id === "demo-n4")).toMatchObject({
      action_label: "Grocery card",
      action_url: "https://example.org/card",
    });
    await req("/demo/edit", {
      form: await formFor({ "need:demo-n4:action-label": "", "need:demo-n4:action-url": "" }),
    });
    expect((await needs()).find((n) => n.id === "demo-n4")).toMatchObject({
      action_label: null,
      action_url: null,
    });
  });

  it("a need missing from the form (a stale tab) keeps its stored values", async () => {
    const form = (await formFor()).filter(
      ([k, v]) => !(k === "ids" && v === "demo-n6") && !k.startsWith("need:demo-n6:"),
    );
    await req("/demo/edit", { form });
    const n6 = (await needs()).find((n) => n.id === "demo-n6");
    expect(n6).toMatchObject({ label: "Power and wifi", active: 1, updated_on: "2026-11-01" });
  });

  it("ignores forged ids from another profile", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT OR IGNORE INTO needs (id, profile_id, kind, label, position, updated_on) VALUES ('x1', 'other', 'food', 'Theirs', 1, '2026-11-01')",
      )
      .run();
    await req("/demo/edit", {
      form: [
        ...(await formFor()),
        ["ids", "x1"],
        ["need:x1:label", "Hacked"],
        ["need:x1:kind", "food"],
        ["need:x1:remove", "1"],
      ],
    });
    expect(await db.prepare("SELECT label FROM needs WHERE id = 'x1'").first()).toEqual({
      label: "Theirs",
    });
  });
});

describe("safety in the editor", () => {
  it("blocks a phone number: nothing saved, the form keeps the text and points at the field", async () => {
    const res = await req("/demo/edit", {
      form: await formFor({ "need:demo-n4:note": "Text me 773-555-1234" }),
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("Not saved yet: please fix these");
    expect(body).toContain('<a href="#need-demo-n4-note">Fix: Phone numbers');
    expect(body).toContain(
      'id="need-demo-n4-note" aria-describedby="need-demo-n4-note-msg" aria-invalid="true"',
    );
    expect(body).toContain("Text me 773-555-1234</textarea>");
    expect((await needs()).find((n) => n.id === "demo-n4")?.note).toBeNull();
  });

  it("a warning needs 'Save anyway', and only for the warnings shown", async () => {
    const form = await formFor({ "need:demo-n5:note": "Usually there every morning" });
    const first = await req("/demo/edit", { form });
    expect(first.status).toBe(400);
    const body = await first.text();
    expect(body).toContain("Please check before saving");
    expect(body).toContain(">Save anyway</button>");
    const key =
      /name="confirm" value="([^"]*)"/
        .exec(body)?.[1]
        ?.replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&") ?? "";
    expect(key).not.toBe("");
    expect((await needs()).find((n) => n.id === "demo-n5")?.note).toBeNull();

    // A different warning with the old confirmation is asked about again.
    const swapped = await req("/demo/edit", {
      form: await formFor({ "need:demo-n5:note": "At 7pm by 1200 W Morse Ave", confirm: key }),
    });
    expect(swapped.status).toBe(400);

    const ok = await req("/demo/edit", {
      form: await formFor({ "need:demo-n5:note": "Usually there every morning", confirm: key }),
    });
    expect(ok.status).toBe(303);
    expect((await needs()).find((n) => n.id === "demo-n5")?.note).toBe(
      "Usually there every morning",
    );
  });

  it("escapes what the owner typed when the form comes back", async () => {
    const res = await req("/demo/edit", {
      form: await formFor({
        "need:demo-n4:label": '<script>x</script>"',
        "need:demo-n4:note": "773-555-1234",
      }),
    });
    const body = await res.text();
    expect(body).not.toContain("<script>x</script>");
    expect(body).toContain("&lt;script&gt;x&lt;/script&gt;&quot;");
  });
});

type LinkRow = { id: string; kind: string; label: string; url: string; position: number };
async function links(): Promise<LinkRow[]> {
  return (
    await db
      .prepare("SELECT * FROM links WHERE profile_id = 'demo-profile' ORDER BY position")
      .all<LinkRow>()
  ).results;
}

describe("editing links", () => {
  it("shows every link with type, text and URL, plus an add row", async () => {
    const body = await (await req("/demo/about")).text();
    expect(body).toContain('<h2 id="links">Links</h2>');
    expect(body).toContain("<legend>Link 1: Give by card</legend>");
    expect(body).toContain("<legend>Add a link</legend>");
    expect(body).toContain('value="https://venmo.com/u/example"');
    expect(body).toMatch(/value="link-down:demo-l1" aria-label="Move down: Give by card"/);
  });

  it("adds a resume link and it appears under Help me find work", async () => {
    await req("/demo/about", {
      form: await formFor({
        "link:new:kind": "resume",
        "link:new:label": "My resume",
        "link:new:url": "https://example.org/new.pdf",
      }),
    });
    const last = (await links()).at(-1);
    expect(last).toMatchObject({
      kind: "resume",
      label: "My resume",
      url: "https://example.org/new.pdf",
      position: 5,
    });
    expect(last?.id).toMatch(/^l-[A-Za-z0-9_-]{16}$/);
    const page = await (await req("/demo")).text();
    expect(page.lastIndexOf("https://example.org/new.pdf")).toBeGreaterThan(
      page.indexOf('id="work-h"'),
    );
  });

  it("edits, reorders and removes links", async () => {
    await req("/demo/about", { form: await formFor({ "link:demo-l2:label": "Venmo @sam" }) });
    expect((await links()).find((l) => l.id === "demo-l2")?.label).toBe("Venmo @sam");

    const moved = await req("/demo/about", {
      form: [...(await formFor()), ["op", "link-up:demo-l2"]],
    });
    expect(moved.headers.get("Location")).toBe("/demo/about");
    expect((await links()).slice(0, 2).map((l) => l.id)).toEqual(["demo-l2", "demo-l1"]);

    await req("/demo/about", { form: await formFor({ "link:demo-l4:remove": "1" }) });
    expect((await links()).map((l) => l.id)).not.toContain("demo-l4");
    expect((await links()).map((l) => l.position)).toEqual([1, 2, 3]);
  });

  it("rejects a look-alike Venmo link and keeps what was typed", async () => {
    const res = await req("/demo/about", {
      form: await formFor({ "link:demo-l2:url": "https://venmo.example.com/u/x" }),
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('<a href="#link-demo-l2-url">Fix: A Venmo link must be on');
    expect(body).toContain('value="https://venmo.example.com/u/x"');
    expect((await links()).find((l) => l.id === "demo-l2")?.url).toBe(
      "https://venmo.com/u/example",
    );
  });

  it("changing only a link still counts as a change (page date moves)", async () => {
    await db
      .prepare("UPDATE profiles SET updated_at = '2026-01-01' WHERE id = 'demo-profile'")
      .run();
    await req("/demo/about", { form: await formFor({ "link:demo-l3:label": "Resume (PDF)" }) });
    const p = await db
      .prepare("SELECT updated_at FROM profiles WHERE id = 'demo-profile'")
      .first<{ updated_at: string }>();
    expect(p?.updated_at).not.toBe("2026-01-01");
  });

  it("ignores forged link ids from another profile", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT OR IGNORE INTO links (id, profile_id, kind, label, url, position) VALUES ('xl', 'other', 'other', 'Theirs', 'https://example.org', 1)",
      )
      .run();
    await req("/demo/about", {
      form: [
        ...(await formFor()),
        ["link-ids", "xl"],
        ["link:xl:label", "Hacked"],
        ["link:xl:remove", "1"],
      ],
    });
    expect(await db.prepare("SELECT label FROM links WHERE id = 'xl'").first()).toEqual({
      label: "Theirs",
    });
  });

  it("a link missing from the form (a stale tab) keeps its stored values", async () => {
    const form = (await formFor()).filter(
      ([k, v]) => !(k === "link-ids" && v === "demo-l3") && !k.startsWith("link:demo-l3:"),
    );
    await req("/demo/about", { form });
    expect((await links()).find((l) => l.id === "demo-l3")).toMatchObject({
      label: "Resume",
      url: "https://example.org/resume.pdf",
    });
  });
});

describe("needs and profile are separate pages", () => {
  it("the Needs tab has the needs; the Profile tab has the intro and links", async () => {
    const needsPage = await (await req("/demo/edit")).text();
    expect(needsPage).toContain("<h1>Your needs</h1>");
    expect(needsPage).toContain('<h2 id="needs">What helps right now</h2>');
    expect(needsPage).not.toContain('<h2 id="links">');
    expect(needsPage).not.toContain('name="intro"');
    expect(needsPage).toContain('<a href="/demo/edit" aria-current="page">');
    const about = await (await req("/demo/about")).text();
    expect(about).toContain("<h1>Your profile</h1>");
    expect(about).toContain('name="intro"');
    expect(about).toContain('<h2 id="links">Links</h2>');
    expect(about).not.toContain('<h2 id="needs">');
    expect(about).toContain('<a href="/demo/about" aria-current="page">');
    expect(about).toContain('<a href="/demo/card">Print QR cards</a>');
  });

  it("each page changes only its own fields, so nothing skips the other page's checks", async () => {
    // Link and intro fields sent to the Needs page are ignored...
    const res = await req("/demo/edit", {
      form: await formFor({
        "link:demo-l2:url": "https://venmo.example.com/u/x",
        intro: "Changed from the wrong page",
        "need:demo-n1:label": "Housing (updated)",
      }),
    });
    expect(res.headers.get("Location")).toBe("/demo/edit?saved=1");
    expect((await links()).find((l) => l.id === "demo-l2")?.url).toBe(
      "https://venmo.com/u/example",
    );
    const p = await db
      .prepare("SELECT intro FROM profiles WHERE id = 'demo-profile'")
      .first<{ intro: string }>();
    expect(p?.intro).not.toBe("Changed from the wrong page");
    expect((await needs()).find((n) => n.id === "demo-n1")?.label).toBe("Housing (updated)");

    // ...and need fields sent to the Profile page are ignored.
    await req("/demo/about", {
      form: await formFor({ "need:demo-n1:label": "Sneaky", "need:demo-n2:remove": "1" }),
    });
    expect((await needs()).find((n) => n.id === "demo-n1")?.label).toBe("Housing (updated)");
    expect((await needs()).map((n) => n.id)).toContain("demo-n2");
    await db
      .prepare("UPDATE needs SET label = 'Housing that takes dogs' WHERE id = 'demo-n1'")
      .run();
  });

  it("a saved warning on one page doesn't block saving the other", async () => {
    await db.prepare("UPDATE needs SET note = 'Free after 7pm' WHERE id = 'demo-n4'").run();
    const res = await req("/demo/about", { form: await formFor({ "cant-use": "Clothes" }) });
    expect(res.headers.get("Location")).toBe("/demo/about?saved=1");
    await db.prepare("UPDATE needs SET note = NULL WHERE id = 'demo-n4'").run();
  });

  it("members are sent to the team page; signed-out people to sign-in", async () => {
    await db.prepare("UPDATE sessions SET member_id = 'm-x'").run();
    expect((await req("/demo/about")).headers.get("Location")).toBe("/demo/team");
    expect((await req("/demo/home")).headers.get("Location")).toBe("/demo/team");
    await db.prepare("DELETE FROM sessions").run();
    expect((await req("/demo/about")).headers.get("Location")).toBe("/demo/signin");
    expect((await req("/demo/home")).headers.get("Location")).toBe("/demo/signin");
  });
});
