import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { linkify, ownerFirstName } from "../src/core/thread.js";
import { toString } from "../src/core/html.js";
import worker, { type Env, handle } from "../src/worker/index.js";
import { createInvite } from "../src/worker/start.js";
import { THREAD_RATE } from "../src/worker/thread.js";
import { makeDb } from "./helpers/db.js";

/**
 * Paths that only happen when something goes wrong, or at the edges: a mail server that
 * fails, an oversized upload, two people racing for one address, the nightly job itself.
 */

const ORIGIN = "https://unhoused-help.app";
let db: D1Database;
let photos: R2Bucket;
let dispose: () => Promise<void>;
let sent: { to: string; text: string }[] = [];
let failMail = false;
let env: Env;
let cookie = "";
const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  photos = made.photos;
  dispose = made.dispose;
  env = {
    DB: db,
    PHOTOS: photos,
    EMAIL: {
      send: (m: { to: string; text: string }) => {
        // A failure that mentions the address, to prove we never log the message.
        if (failMail) return Promise.reject(new Error(`mailbox ${m.to} unavailable`));
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    } as unknown as SendEmail,
  };
});
afterAll(async () => {
  errors.mockRestore();
  await dispose();
});
beforeEach(async () => {
  cookie = "";
  sent = [];
  failMail = false;
  errors.mockClear();
  await db.batch([
    db.prepare("DELETE FROM members"),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM rate_limits"),
    db.prepare("DELETE FROM messages"),
    db.prepare("DELETE FROM direct_messages"),
    db.prepare("DELETE FROM claims"),
    db.prepare("DELETE FROM invites"),
    db.prepare("DELETE FROM profiles WHERE id != 'demo-profile'"),
  ]);
});
afterEach(() => {
  // Whatever failed, no log line ever holds an email address.
  for (const call of errors.mock.calls) expect(call.join(" ")).not.toContain("@");
});

function req(path: string, form?: Record<string, string>, ip = "192.0.2.90") {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip });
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
  cookie =
    ((await req("/demo/signin", { token })).headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
async function addMember(id: string, name: string, email: string, status = "active") {
  // Through the join form, so it's stored the way real members are (encrypted).
  const saved = cookie;
  cookie = "";
  await req("/demo/join", { name, email, agree: "on" }, `198.51.100.${String(id.length)}`);
  cookie = saved;
  const row = await db
    .prepare("SELECT id FROM members WHERE display_name = ?")
    .bind(name)
    .first<{ id: string }>();
  if (status === "active" && row !== null) {
    await db.prepare("UPDATE members SET status = 'active' WHERE id = ?").bind(row.id).run();
  }
  return row?.id ?? "";
}

describe("when email fails", () => {
  it("approving still works and says the welcome wasn't sent", async () => {
    const id = await addMember("m1", "Maria", "maria@example.org", "pending");
    await signIn("sam@example.org");
    failMail = true;
    const res = await req("/demo/team", { op: `approve:${id}` });
    expect(res.headers.get("Location")).toBe("/demo/team?team=not-sent#team");
    const row = await db.prepare("SELECT status FROM members WHERE id = ?").bind(id).first();
    expect(row).toEqual({ status: "active" });
    expect(errors).toHaveBeenCalledWith("welcome email failed to send");
  });

  it("an update is still posted when its emails fail", async () => {
    await addMember("m2", "Lee", "lee@example.org");
    await signIn("sam@example.org");
    failMail = true;
    const res = await req("/demo/team", { op: "post", body: "New coat, thank you", update: "1" });
    expect(res.headers.get("Location")).toBe("/demo/team?done=posted&emailed=0");
    expect(await (await req("/demo/team")).text()).toContain("New coat, thank you");
    expect(errors).toHaveBeenCalledWith("update email failed to send");
  });

  it("a thank-you card is still saved when its email fails", async () => {
    await signIn("sam@example.org");
    failMail = true;
    const res = await req("/demo/thanks", {
      name: "Maria",
      email: "maria@example.org",
      need: "demo-n4",
      note: "",
      done: "",
    });
    expect(res.status).toBe(303);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM thanks").first<{ n: number }>();
    expect(n?.n).toBeGreaterThan(0);
    expect(errors).toHaveBeenCalledWith("thank-you email failed to send");
  });

  it("a claim still counts when the owner's alert email fails", async () => {
    await addMember("m3", "Pat", "pat@example.org");
    await signIn("pat@example.org");
    failMail = true;
    await req("/demo/team", { op: "claim:demo-n4" });
    const claim = await db.prepare("SELECT need_id FROM claims").first();
    expect(claim).toEqual({ need_id: "demo-n4" });
    expect(errors).toHaveBeenCalledWith("claim alert email failed to send");
  });

  it("asking for a sign-in link answers the same when the email fails", async () => {
    failMail = true;
    const res = await req("/demo/signin", { email: "sam@example.org" });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("If that email belongs to this page");
    expect(errors).toHaveBeenCalledWith("sign-in email failed to send");
  });
});

describe("limits and edges", () => {
  it("an upload that says it's too big is refused before it's read", async () => {
    await signIn("sam@example.org");
    const form = new FormData();
    form.set("op", "photo");
    form.set("alt", "Sam");
    form.set("photo", new File([readFileSync("test/fixtures/plain.jpg")], "p.jpg"));
    const body = await new Response(form).arrayBuffer();
    const res = await handle(
      new Request(`${ORIGIN}/demo/about`, {
        method: "POST",
        body,
        headers: {
          "Sec-Fetch-Site": "same-origin",
          Cookie: cookie,
          "Content-Type": new Response(form).headers.get("Content-Type") ?? "",
          "Content-Length": String(6 * 1024 * 1024),
        },
      }),
      env,
    );
    expect(res.headers.get("Location")).toBe("/demo/about?photo=too-big#photo-h");
    expect((await photos.list()).objects).toHaveLength(0);
  });

  it("two invites racing for the same address make one page; the other is told it's taken", async () => {
    const [a, b] = [await createInvite(db, Date.now()), await createInvite(db, Date.now())];
    const fields = {
      slug: "same-name",
      displayName: "Rae",
      area: "Uptown, Chicago",
      intro: "Hi there.",
      ownerEmail: "rae@example.org",
      contactEmail: "rae@example.org",
    };
    const [r1, r2] = await Promise.all([
      req("/start", { invite: a, ...fields }, "203.0.113.1"),
      req("/start", { invite: b, ...fields }, "203.0.113.2"),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 400]);
    const loser = r1.status === 400 ? r1 : r2;
    expect(await loser.text()).toContain("That address is taken. Try another.");
    const left = await db.prepare("SELECT COUNT(*) AS n FROM invites").first<{ n: number }>();
    expect(left?.n).toBe(1); // the loser keeps their invite
  });

  it("the setup form refuses fields that are too long", async () => {
    const invite = await createInvite(db, Date.now());
    const res = await req("/start", {
      invite,
      slug: "long-one",
      displayName: "R".repeat(200),
      area: "A".repeat(200),
      intro: "I".repeat(5000),
      ownerEmail: "rae@example.org",
      contactEmail: "rae@example.org",
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    // Each of the 3 messages shows twice: in the list at the top, and next to its field.
    const list = body.slice(body.indexOf('id="problems"'), body.indexOf("</ul></div>"));
    expect(list.match(/Keep it under/g)).toHaveLength(3);
    expect(body.match(/Keep it under/g)).toHaveLength(6);
  });

  it(`owner updates are limited to ${String(THREAD_RATE.updatesPerDay)} a day`, async () => {
    await signIn("sam@example.org");
    for (let i = 0; i < THREAD_RATE.updatesPerDay; i++) {
      await req("/demo/team", { op: "post", body: `Update ${String(i)}`, update: "1" });
    }
    const res = await req("/demo/team", { op: "post", body: "One too many", update: "1" });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("One too many"); // what was typed is kept
  });

  it("the nightly job runs the cleanup", async () => {
    await db
      .prepare(
        "INSERT INTO sessions (token_hash, profile_id, member_id, created_at, expires_at) VALUES ('expired', 'demo-profile', NULL, 0, 1)",
      )
      .run();
    await worker.scheduled({} as ScheduledController, env);
    const n = await db.prepare("SELECT COUNT(*) AS n FROM sessions").first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it("Home and the inbox word counts and long messages for people", async () => {
    const maria = await addMember("m4", "Maria", "maria@example.org");
    await addMember("m55", "Ann", "ann@example.org", "pending");
    await addMember("m666", "Bo", "bo@example.org", "pending");
    const long = "a long message ".repeat(10);
    await signIn("maria@example.org");
    await req("/demo/messages", { op: "send", body: "first" });
    await req("/demo/messages", { op: "send", body: long });
    await signIn("sam@example.org");
    const home = await (await req("/demo/home")).text();
    expect(home).toContain("2 new private messages");
    expect(home).toContain("2 people want to join");
    const inbox = await (await req("/demo/messages")).text();
    expect(inbox).toContain(`${long.trim().slice(0, 79)}…`);
    expect(inbox).not.toContain(long.trim());
    expect(maria).not.toBe("");
  });

  it("junk delete requests in messages change nothing", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/messages", { op: "delete-dm:not-an-id" });
    expect(res.status).toBe(303);
    const empty = await req("/demo/messages?with=nobody", { op: "send", body: "" });
    expect([303, 400, 404]).toContain(empty.status);
  });
});

describe("small text helpers", () => {
  it("names the person, even when the page name starts with '&'", () => {
    expect(ownerFirstName("Jerry & Bash")).toBe("Jerry");
    expect(ownerFirstName("& Bash")).toBe("& Bash");
  });

  it("doesn't turn a bare https:// into a link", () => {
    expect(toString(linkify("see https:// later"))).not.toContain("<a ");
  });
});
