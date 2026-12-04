import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CLAIM_ALERTS_PER_DAY } from "../src/worker/claims.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
const MARIA = "m-Maria00000000000";
const LEE = "m-Lee0000000000000";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";
let ip = "198.19.0.1";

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
  cookie = "";
  sent = [];
  ip = `198.19.0.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of ["claims", "messages", "members", "sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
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
  await req("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  sent = [];
}

describe("claim alerts", () => {
  it("emails the owner's help address when someone says I've got this", async () => {
    await signIn("maria@example.org");
    await req("/demo/team", { op: "claim:demo-n4" });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("sam@example.org");
    expect(sent[0]?.subject).toBe('Maria said "I\'ve got this": Food');
    expect(sent[0]?.text).toContain("https://unhoused-help.app/demo/team#needs-h");
    expect(sent[0]?.text).not.toContain("maria@example.org");
  });

  it("sends nothing when the claim didn't happen", async () => {
    await signIn("maria@example.org");
    await req("/demo/team", { op: "claim:demo-n4" });
    await signIn("lee@example.org");
    await req("/demo/team", { op: "claim:demo-n4" }); // taken
    await req("/demo/team", { op: "claim:nope" }); // gone
    await req("/demo/team", { op: "claim:demo-n7" }); // hidden
    expect(sent).toHaveLength(0);
  });

  it("has a daily cap, so a busy day can't flood the inbox", async () => {
    await signIn("maria@example.org");
    for (let i = 0; i < CLAIM_ALERTS_PER_DAY; i++) {
      await req("/demo/team", { op: "claim:demo-n4" });
      await req("/demo/team", { op: "release:demo-n4" });
    }
    expect(sent).toHaveLength(CLAIM_ALERTS_PER_DAY);
    await req("/demo/team", { op: "claim:demo-n4" });
    expect(sent).toHaveLength(CLAIM_ALERTS_PER_DAY);
    // The claim itself still works.
    expect(await db.prepare("SELECT member_id FROM claims").first()).toEqual({ member_id: MARIA });
  });
});

describe("stop update emails", () => {
  const update = async (body: string) => {
    await signIn("sam@example.org");
    await req("/demo/team", { op: "post", body, update: "1" });
  };
  const linkFor = (to: string) =>
    /(https:\/\/unhoused-help\.app\/demo\/unsubscribe\?t=[A-Za-z0-9_-]{43})/.exec(
      sent.find((m) => m.to === to)?.text ?? "",
    )?.[1] ?? "";

  it("every update email has a personal link, and the same one each time", async () => {
    await update("First");
    const first = linkFor("maria@example.org");
    expect(first).not.toBe("");
    expect(linkFor("lee@example.org")).not.toBe(first);
    await update("Second");
    expect(linkFor("maria@example.org")).toBe(first);
  });

  it("opening the link changes nothing (email scanners open links); the button does", async () => {
    await update("Hello");
    const path = linkFor("maria@example.org").replace(ORIGIN, "");
    cookie = "";
    const page = await req(path);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<h1>Stop update emails from Sam?</h1>");
    const emailsOn = () =>
      db.prepare("SELECT email_updates AS e FROM members WHERE id = ?").bind(MARIA).first();
    expect(await emailsOn()).toEqual({ e: 1 });

    const done = await req(path, {});
    expect(done.status).toBe(200);
    expect(await done.text()).toContain("You won't get update emails from Sam anymore.");
    expect(await emailsOn()).toEqual({ e: 0 });
    // Still on the team, and Lee is unaffected.
    expect(
      await db
        .prepare("SELECT status, email_updates AS e FROM members WHERE id = ?")
        .bind(LEE)
        .first(),
    ).toEqual({ status: "active", e: 1 });

    sent = [];
    await update("Next");
    expect(sent.map((m) => m.to)).toEqual(["lee@example.org"]);
  });

  it("refuses bad, foreign or stale links, and posts from other sites", async () => {
    await update("Hello");
    const path = linkFor("maria@example.org").replace(ORIGIN, "");
    cookie = "";
    expect((await req("/demo/unsubscribe?t=short")).status).toBe(400);
    expect((await req(`/demo/unsubscribe?t=${"x".repeat(43)}`, {})).status).toBe(400);
    expect((await req(path, {}, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    // A link for one person's page does nothing on another's.
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    expect((await req(path.replace("/demo/", "/other/"), {})).status).toBe(400);
    // Someone who left can't be "unsubscribed" into anything.
    await db.prepare("DELETE FROM members WHERE id = ?").bind(MARIA).run();
    expect((await req(path, {})).status).toBe(400);
  });
});
