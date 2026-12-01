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
const teamPage = async () => (await req("/demo/team")).text();
const section = (html: string) =>
  html.slice(html.indexOf('id="needs-h"'), html.indexOf('id="post-h"'));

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

  it("the editor says who has it; marking it met sends them a card, once, listed on their team page", async () => {
    await signIn("maria@example.org");
    await claim("demo-n4");
    await signIn("sam@example.org");
    expect(await (await req("/demo/edit")).text()).toContain(
      "<strong>Maria</strong> is on it (support team). Marking this met sends Maria a thank-you card.",
    );
    const res = await saveEditorMarkingMet("demo-n4");
    expect(res.headers.get("Location")).toBe("/demo/edit?saved=1&thanked=1");
    expect(sent.map((m) => m.to)).toEqual(["maria@example.org"]);
    expect(sent[0]?.text).toContain('for helping with "Food"');
    expect(await claims()).toEqual([]);
    const card = await db
      .prepare("SELECT helper_name, member_id, note FROM thanks")
      .first<{ helper_name: string; member_id: string; note: string | null }>();
    expect(card).toEqual({ helper_name: "Maria", member_id: MARIA, note: null });

    // Saving again doesn't send another.
    sent = [];
    expect((await saveEditorMarkingMet("demo-n4")).headers.get("Location")).toBe(
      "/demo/edit?saved=1",
    );
    expect(sent).toHaveLength(0);

    await signIn("maria@example.org");
    const page = await teamPage();
    expect(page).toContain('<h2 id="cards-h">Your thank-you cards</h2>');
    expect(page).toContain("for Food");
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
});
