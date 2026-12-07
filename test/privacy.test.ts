import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { CLEANUP, cleanup } from "../src/worker/cleanup.js";
import { makeDb } from "./helpers/db.js";

/** Findings from the Dec 2, 2026 security and privacy audit, each pinned by a test. */

const ORIGIN = "https://unhoused-help.app";
const DAY = 24 * 60 * 60 * 1000;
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
function req(path: string, form?: Record<string, string>, c = cookie) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.55" });
  if (c) h.set("Cookie", c);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
async function signIn(email: string): Promise<string> {
  sent = [];
  await req("/demo/signin", { email }, "");
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { token }, "");
  return (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const count = async (sql: string) => (await db.prepare(sql).first<{ n: number }>())?.n ?? -1;

describe("sign-in tokens don't keep the email address", () => {
  it("a used link is deleted on the spot, not kept until someone asks again", async () => {
    cookie = await signIn("sam@example.org");
    expect(cookie).not.toBe("");
    expect(await count("SELECT COUNT(*) AS n FROM login_tokens")).toBe(0);
  });
});

describe("sign out on all devices", () => {
  it("ends every owner session, including ones on other phones", async () => {
    const phone = await signIn("sam@example.org");
    const laptop = await signIn("sam@example.org");
    expect((await req("/demo/home", undefined, phone)).status).toBe(200);
    const page = await (await req("/demo/home", undefined, laptop)).text();
    expect(page).toContain('name="all" value="1"');
    expect(page).toContain("Sign out on all devices");
    const res = await req("/demo/signout", { all: "1" }, laptop);
    expect(res.headers.get("Location")).toBe("/demo");
    expect((await req("/demo/home", undefined, phone)).headers.get("Location")).toBe(
      "/demo/signin",
    );
    expect(await count("SELECT COUNT(*) AS n FROM sessions")).toBe(0);
  });

  it("for a member, ends only that member's sessions", async () => {
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Pri0000000000000', 'demo-profile', 'pri@example.org', 'Pri', 'active', 1)",
      )
      .run();
    const owner = await signIn("sam@example.org");
    const member = await signIn("pri@example.org");
    await req("/demo/signout", { all: "1" }, member);
    expect((await req("/demo/home", undefined, owner)).status).toBe(200);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE member_id IS NOT NULL")).toBe(0);
  });

  it("a plain sign-out still ends only this device", async () => {
    const phone = await signIn("sam@example.org");
    const laptop = await signIn("sam@example.org");
    await req("/demo/signout", {}, laptop);
    expect((await req("/demo/home", undefined, phone)).status).toBe(200);
  });
});

describe("daily cleanup", () => {
  it("deletes expired sessions, stale rate limits, used or old tokens, and unanswered join requests", async () => {
    const now = 100 * DAY;
    await db.batch([
      db
        .prepare(
          "INSERT INTO sessions (token_hash, profile_id, member_id, created_at, expires_at) VALUES ('old', 'demo-profile', NULL, 0, ?), ('live', 'demo-profile', NULL, 0, ?)",
        )
        .bind(now - 1, now + DAY),
      db
        .prepare(
          "INSERT INTO rate_limits (key, window_start, count) VALUES ('stale', ?, 1), ('fresh', ?, 1)",
        )
        .bind(now - CLEANUP.rateLimitKeepMs - 1, now - 1000),
      db
        .prepare(
          "INSERT INTO login_tokens (token_hash, profile_id, email, expires_at) VALUES ('t-old', 'demo-profile', 'a@example.org', ?), ('t-live', 'demo-profile', 'b@example.org', ?)",
        )
        .bind(now - 1, now + 60_000),
      db
        .prepare(
          "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Old0000000000000', 'demo-profile', 'old@example.org', 'Old', 'pending', ?), ('m-New0000000000000', 'demo-profile', 'new@example.org', 'New', 'pending', ?), ('m-Act0000000000000', 'demo-profile', 'act@example.org', 'Act', 'active', 0)",
        )
        .bind(now - CLEANUP.pendingJoinKeepMs - 1, now - DAY),
    ]);
    const removed = await cleanup(db, now);
    expect(removed).toEqual({
      sessions: 1,
      rateLimits: 1,
      loginTokens: 1,
      joinRequests: 1,
      invites: 0,
    });
    const ids = (
      await db.prepare("SELECT id FROM members ORDER BY id").all<{ id: string }>()
    ).results.map((r) => r.id);
    expect(ids).toEqual(["m-Act0000000000000", "m-New0000000000000"]);
    expect(await count("SELECT COUNT(*) AS n FROM sessions WHERE token_hash = 'live'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM rate_limits WHERE key = 'fresh'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM login_tokens WHERE token_hash = 't-live'")).toBe(
      1,
    );
  });

  it("keeps team posts and private messages however old they are (they go with the page)", async () => {
    const now = 1000 * DAY;
    await db.batch([
      db.prepare(
        "INSERT INTO messages (id, profile_id, member_id, kind, body, created_at) VALUES ('msg-ancient', 'demo-profile', NULL, 'message', 'Thanks all', 0)",
      ),
      db.prepare(
        "INSERT INTO direct_messages (id, profile_id, member_id, from_owner, body, created_at) VALUES ('dm-ancient', 'demo-profile', 'm-Act0000000000000', 1, 'Thank you', 0)",
      ),
    ]);
    await cleanup(db, now);
    expect(await count("SELECT COUNT(*) AS n FROM messages WHERE id = 'msg-ancient'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS n FROM direct_messages WHERE id = 'dm-ancient'")).toBe(
      1,
    );
  });
});

describe("small hardening", () => {
  it("a private thank-you card link isn't marked for shared caches", async () => {
    await db
      .prepare(
        "INSERT INTO thanks (id, profile_id, need_kind, helper_name, need_label, note, card_key, rarity, created_at) VALUES ('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'demo-profile', 'food', 'Lee', 'Food', 'a private note', 'full-bowl', 'common', 1)",
      )
      .run();
    const res = await req("/t/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("notice names from the address can't reach built-in object properties", async () => {
    const owner = await signIn("sam@example.org");
    for (const path of [
      "/demo/team?done=constructor",
      "/demo/team?team=toString",
      "/demo/messages?done=__proto__",
      "/demo/about?avatar=constructor",
    ]) {
      const page = await (await req(path, undefined, owner)).text();
      expect(page, path).not.toContain("[native code]");
      expect(page, path).not.toContain("[object Object]");
    }
  });
});
