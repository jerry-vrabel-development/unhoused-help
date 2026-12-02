import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { MAX_OPEN_CLAIMS } from "../src/worker/claims.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";
let ip = "192.0.2.1";

const MARIA = "m-Maria00000000000";
const LEE = "m-Lee0000000000000";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  dispose = made.dispose;
  env = {
    DB: db,
    EMAIL: {
      send: (m: { to: string; subject: string; text: string }) => {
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
  sent = [];
  cookie = "";
  ip = `192.0.2.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of [
    "claims",
    "thanks",
    "messages",
    "members",
    "sessions",
    "login_tokens",
    "rate_limits",
  ]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.prepare("UPDATE needs SET done_on = NULL").run();
  const add = db.prepare(
    "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES (?, 'demo-profile', ?, ?, 'active', ?)",
  );
  await db.batch([
    add.bind(MARIA, "maria@example.org", "Maria", 1),
    add.bind(LEE, "lee@example.org", "Lee", 2),
  ]);
});

function req(path: string, form?: Record<string, string>, headers: Record<string, string> = {}) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip, ...headers });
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
  sent = [];
}

const claim = (needId: string) => req("/demo/team", { op: `claim:${needId}` });
const release = (needId: string) => req("/demo/team", { op: `release:${needId}` });
const claims = async () =>
  (
    await db
      .prepare("SELECT need_id, member_id FROM claims ORDER BY need_id")
      .all<{ need_id: string; member_id: string }>()
  ).results;
const cards = async () =>
  (
    await db
      .prepare("SELECT helper_name, member_id, note, opened_at FROM thanks ORDER BY created_at")
      .all()
  ).results;
const cardIds = async () =>
  (await db.prepare("SELECT id FROM thanks ORDER BY created_at").all<{ id: string }>()).results.map(
    (r) => r.id,
  );
const teamPage = async () => (await req("/demo/team")).text();
const section = (html: string) => {
  const start = html.indexOf('id="needs-h"');
  return html.slice(start, html.indexOf("</section>", start));
};

/** The editor form as the browser would send it, with one need's Met box ticked. */
async function saveEditorMarkingMet(needId: string): Promise<Response> {
  const html = await (await req("/demo/edit")).text();
  const form = new URLSearchParams();
  // Every named input, textarea and select in the main editor form, with its current value.
  const main = html.slice(html.indexOf('<form method="post" action="/demo/edit"'));
  for (const m of main.matchAll(/<input ([^>]*)>/g)) {
    const attrs = m[1] ?? "";
    const name = /name="([^"]+)"/.exec(attrs)?.[1];
    if (name === undefined) continue;
    const type = /type="([^"]+)"/.exec(attrs)?.[1] ?? "text";
    const value = (/value="([^"]*)"/.exec(attrs)?.[1] ?? "").replaceAll("&amp;", "&");
    if (type === "checkbox") {
      if (attrs.includes(" checked") || name === `need:${needId}:done`) form.append(name, value);
    } else form.append(name, value);
  }
  for (const m of main.matchAll(/<textarea [^>]*name="([^"]+)"[^>]*>([^<]*)<\/textarea>/g)) {
    form.append(m[1] ?? "", (m[2] ?? "").replaceAll("&amp;", "&").replaceAll("&#39;", "'"));
  }
  for (const m of main.matchAll(/<select [^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    form.append(m[1] ?? "", /<option value="([^"]*)" selected>/.exec(m[2] ?? "")?.[1] ?? "");
  }
  form.set("op", "save");
  const h = new Headers({
    "Sec-Fetch-Site": "same-origin",
    "CF-Connecting-IP": ip,
    Cookie: cookie,
  });
  return handle(
    new Request(`${ORIGIN}/demo/edit`, { method: "POST", body: form, headers: h }),
    env,
  );
}

describe("claims", () => {
  it("a member claims an open need; everyone sees who, and nobody else can take it", async () => {
    await signIn("maria@example.org");
    const res = await claim("demo-n4");
    expect(res.headers.get("Location")).toBe("/demo/team?done=claimed#needs-h");
    expect(await claims()).toEqual([{ need_id: "demo-n4", member_id: MARIA }]);
    expect(section(await teamPage())).toContain("<strong>You're on it.</strong>");

    await signIn("lee@example.org");
    const mine = section(await teamPage());
    expect(mine).toContain("<strong>Maria</strong> is on it.");
    expect(mine).not.toContain('value="release:demo-n4"');
    expect((await claim("demo-n4")).headers.get("Location")).toBe("/demo/team?done=taken#needs-h");
    expect(await release("demo-n4")).toBeTruthy();
    expect(await claims()).toEqual([{ need_id: "demo-n4", member_id: MARIA }]);
  });

  it("only open, shown needs of this profile can be claimed", async () => {
    await db.prepare("UPDATE needs SET done_on = '2026-12-01' WHERE id = 'demo-n5'").run();
    await signIn("maria@example.org");
    for (const id of ["demo-n5", "demo-n7", "nope", "../x"]) {
      expect((await claim(id)).headers.get("Location")).toBe("/demo/team?done=gone#needs-h");
    }
    expect(await claims()).toEqual([]);
    const page = section(await teamPage());
    expect(page).not.toContain("Showers"); // met
    expect(page).not.toContain("A place to work"); // hidden
    expect(page).toContain("Housing that takes dogs");
  });

  it("caps open claims per member", async () => {
    await signIn("maria@example.org");
    for (const id of ["demo-n1", "demo-n2", "demo-n3", "demo-n4", "demo-n5"].slice(
      0,
      MAX_OPEN_CLAIMS,
    )) {
      await claim(id);
    }
    expect((await claim("demo-n6")).headers.get("Location")).toBe("/demo/team?done=limit#needs-h");
  });

  it("members release their own; the owner can release any but can't claim", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await release("demo-n4");
    expect(await claims()).toEqual([]);
    await claim("demo-n4");
    await signIn("sam@example.org");
    expect(section(await teamPage())).toContain('value="release:demo-n4"');
    await claim("demo-n1");
    await release("demo-n4");
    expect(await claims()).toEqual([]);
  });

  it("the public page says someone's on it, never who", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    cookie = "";
    const page = await (await req("/demo")).text();
    expect(page).toContain("Someone on the support team is on it.");
    expect(page.match(/Someone on the support team is on it\./g)).toHaveLength(1);
    expect(page).not.toContain("Maria");
  });

  it("the editor says who has it; marking it met leaves them a sealed card in the app, once, no email", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await signIn("sam@example.org");
    expect(await (await req("/demo/edit")).text()).toContain(
      "<strong>Maria</strong> is on it (support team). Marking this met sends Maria a thank-you card.",
    );
    const res = await saveEditorMarkingMet("demo-n4");
    expect(res.headers.get("Location")).toBe("/demo/edit?saved=1&carded=1");
    expect(sent).toHaveLength(0);
    expect(await claims()).toEqual([]);
    expect(await cards()).toEqual([
      { helper_name: "Maria", member_id: MARIA, note: null, opened_at: null },
    ]);
    expect(await (await req("/demo/edit?saved=1&carded=1")).text()).toContain(
      "A thank-you card is waiting, sealed, on the team page for whoever had that need.",
    );

    // Saving again doesn't make another.
    expect((await saveEditorMarkingMet("demo-n4")).headers.get("Location")).toBe(
      "/demo/edit?saved=1",
    );
    expect(await cards()).toHaveLength(1);
  });

  it("a member opens a sealed card on the team page, and it joins their collection", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await signIn("sam@example.org");
    await req("/demo/team", { op: "met:demo-n4" });
    const [card] = await cardIds();

    await signIn("maria@example.org");
    const sealed = await teamPage();
    expect(sealed).toContain('<h2 id="gift-h">Sam sent you a thank-you card</h2>');
    expect(sealed).toContain(`value="open-card:${card ?? ""}"`);
    expect(sealed).toContain("For Food");
    expect(sealed).not.toContain('id="cards-h"');
    // The sealed card comes before everything else on the page.
    expect(sealed.indexOf('id="gift-h"')).toBeLessThan(sealed.indexOf('id="updates-h"'));

    const opened = await req("/demo/team", { op: `open-card:${card ?? ""}` });
    expect(opened.headers.get("Location")).toBe(`/demo/team?card=${card ?? ""}#gift-h`);
    const page = await (await req(`/demo/team?card=${card ?? ""}`)).text();
    expect(page).toContain('<h2 id="gift-h">Your new card</h2>');
    expect(page).toMatch(/<div class="card (common|rare)">/);
    expect(page).toContain("For Food. With thanks from Sam,");
    expect(page).toContain('<h2 id="cards-h">Your thank-you cards</h2>');
    expect(page).toMatch(/1 card: 1 (common|rare)\./);
    expect(page).not.toContain("open-card:");
    // Afterwards it's just in the collection.
    expect(await teamPage()).not.toContain('id="gift-h"');
  });

  it("only the card's member can open it", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await signIn("sam@example.org");
    await req("/demo/team", { op: "met:demo-n4" });
    const [card] = await cardIds();
    await req("/demo/team", { op: `open-card:${card ?? ""}` }); // the owner
    await signIn("lee@example.org");
    expect(
      (await req("/demo/team", { op: `open-card:${card ?? ""}` })).headers.get("Location"),
    ).toBe("/demo/team");
    expect((await req("/demo/team", { op: "open-card:../x" })).headers.get("Location")).toBe(
      "/demo/team",
    );
    expect((await cards())[0]?.opened_at).toBeNull();
  });

  it("the owner marks a claimed need met and thanks the claimer in one tap", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    expect(section(await teamPage())).not.toContain("Mark met");
    // Members can't use it.
    await req("/demo/team", { op: "met:demo-n4" });
    expect(await cards()).toHaveLength(0);

    await signIn("sam@example.org");
    const page = section(await teamPage());
    expect(page).toContain('value="met:demo-n4" class="primary">Mark met and thank Maria</button>');
    // Only claimed needs get the button.
    expect(page).not.toContain('value="met:demo-n1"');
    expect((await req("/demo/team", { op: "met:demo-n1" })).headers.get("Location")).toBe(
      "/demo/team?done=gone#needs-h",
    );
    const res = await req("/demo/team", { op: "met:demo-n4" });
    expect(res.headers.get("Location")).toBe("/demo/team?done=card-sent#needs-h");
    expect(sent).toHaveLength(0);
    expect(await claims()).toEqual([]);
    expect(await cards()).toHaveLength(1);
    expect(section(await teamPage())).not.toContain("Food");
    cookie = "";
    const pub = await (await req("/demo")).text();
    expect(pub.slice(pub.indexOf('id="met-h"'))).toContain("Food");
    // Again does nothing.
    await signIn("sam@example.org");
    await req("/demo/team", { op: "met:demo-n4" });
    expect(await cards()).toHaveLength(1);
  });

  it("the owner sends a member a card in the app; a note makes it legendary", async () => {
    await signIn("sam@example.org");
    const page = await teamPage();
    expect(page).toContain('<h2 id="send-card-h">Send a thank-you card</h2>');
    expect(page).toContain(`<option value="${MARIA}">Maria</option>`);
    expect(page).toContain('<option value="general">Being on the support team</option>');
    expect(page).toContain('<option value="demo-n4">Food</option>');
    expect(page).not.toContain('<option value="demo-n7">'); // hidden need

    const res = await req("/demo/team", {
      op: "send-card",
      member: MARIA,
      need: "general",
      note: "You showed up every week.",
    });
    expect(res.headers.get("Location")).toBe("/demo/team?done=card-sent");
    expect(sent).toHaveLength(0);
    const row = await db
      .prepare("SELECT need_label, rarity, member_id FROM thanks")
      .first<{ need_label: string; rarity: string; member_id: string }>();
    expect(row).toEqual({
      need_label: "Being on the support team",
      rarity: "legendary",
      member_id: MARIA,
    });
    await signIn("maria@example.org");
    expect(await teamPage()).toContain("For Being on the support team");
  });

  it("validates the card form and keeps it owner-only", async () => {
    await signIn("sam@example.org");
    const bad = async (form: Record<string, string>, message: string) => {
      const res = await req("/demo/team", { op: "send-card", ...form });
      expect(res.status).toBe(400);
      expect(await res.text()).toContain(message);
    };
    await bad({ member: "m-nobody0000000000", need: "general" }, "Pick who the card is for.");
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Pend000000000000', 'demo-profile', 'p@example.org', 'Pend', 'pending', 3)",
      )
      .run();
    await bad({ member: "m-Pend000000000000", need: "general" }, "Pick who the card is for.");
    await bad({ member: MARIA, need: "nope" }, "Pick what it&#39;s for.");
    await bad({ member: MARIA, need: "general", note: "Call me 312-555-0142" }, "312-555-0142");
    await bad({ member: MARIA, need: "general", note: "x".repeat(501) }, "under 500");
    expect(await cards()).toHaveLength(0);

    await signIn("maria@example.org");
    expect(await teamPage()).not.toContain("send-card-h");
    await req("/demo/team", { op: "send-card", member: MARIA, need: "general" });
    expect(await cards()).toHaveLength(0);
  });

  it("a hand-sent card with 'mark done' settles the claim: no second card", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await signIn("sam@example.org");
    await req("/demo/thanks", {
      name: "Maria",
      email: "maria@example.org",
      need: "demo-n4",
      note: "You're the best",
      done: "1",
    });
    expect(sent).toHaveLength(1);
    expect(await claims()).toEqual([]);
    sent = [];
    await saveEditorMarkingMet("demo-n4");
    expect(sent).toHaveLength(0);
  });

  it("leaving or being removed releases claims and unlinks cards", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await db
      .prepare(
        "INSERT INTO thanks (id, profile_id, need_kind, need_label, helper_name, card_key, rarity, created_at, member_id) VALUES (?, 'demo-profile', 'food', 'Food', 'Maria', 'food-1', 'common', 0, ?)",
      )
      .bind("c".repeat(43), MARIA)
      .run();
    await req("/demo/team", { op: "leave", sure: "1" });
    expect(await claims()).toEqual([]);
    expect(await db.prepare("SELECT member_id FROM thanks").first()).toEqual({ member_id: null });
    // The card itself still opens.
    expect((await req(`/t/${"c".repeat(43)}`)).status).toBe(200);

    await signIn("lee@example.org");
    await claim("demo-n1");
    await signIn("sam@example.org");
    await req("/demo/team", { op: `remove:${LEE}` });
    expect(await claims()).toEqual([]);
  });

  it("a removed need takes its claim with it", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await db.prepare("DELETE FROM needs WHERE id = 'demo-n4'").run();
    expect(await claims()).toEqual([]);
    await db
      .prepare(
        "INSERT INTO needs (id, profile_id, kind, label, note, position, active, updated_on) VALUES ('demo-n4', 'demo-profile', 'food', 'Food', NULL, 4, 1, '2026-11-20')",
      )
      .run();
  });

  it("Home shows what's waiting: join requests, claimed needs, and counts", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Pend000000000000', 'demo-profile', 'p@example.org', 'Pend', 'pending', 3)",
      )
      .run();
    await signIn("sam@example.org");
    const home = await (await req("/demo/home")).text();
    expect(home).toContain("<h1>Hi Sam</h1>");
    expect(home).toContain(
      '<a href="/demo/team#team">1 person wants to join your support team</a>',
    );
    expect(home).toContain('<a href="/demo/team#needs-h"><strong>Maria</strong> is on Food</a>');
    expect(home).toContain("<dt>Open needs</dt><dd>6</dd>");
    expect(home).toContain("<dt>Team</dt><dd>2</dd>");
    expect(home).not.toContain("p@example.org");
    // The tabs: Home is current, and Team shows 2 things waiting (a request and a claim).
    expect(home).toContain('<a href="/demo/home" aria-current="page">');
    expect(home).toMatch(/Team<span class="count"><span class="visually-hidden">, <\/span>2</);
    expect(home).toContain('<a class="skip" href="#content">Skip to content</a>');
    // Nothing waiting: says so.
    await db.prepare("DELETE FROM claims").run();
    await db.prepare("DELETE FROM members WHERE status = 'pending'").run();
    expect(await (await req("/demo/home")).text()).toContain("<p>Nothing right now.</p>");
  });

  it("members get their own tabs: Team and the owner's page", async () => {
    await signIn("maria@example.org");
    const page = await teamPage();
    expect(page).toContain('<nav class="tabs" aria-label="Support team pages">');
    expect(page).toContain('<a href="/demo/team" aria-current="page">');
    expect(page).toContain("Sam&#39;s page");
    expect(page).not.toContain('href="/demo/home"');
    expect(page).not.toContain('id="team"'); // no member management
  });
});
