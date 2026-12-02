import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { checkJoin, joinRequestEmail } from "../src/core/team.js";
import { type Env, handle } from "../src/worker/index.js";
import { JOIN_LIMITS } from "../src/worker/team.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";
let ip = "203.0.113.10";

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
  ip = `203.0.113.${String(Math.floor(Math.random() * 200) + 1)}`;
  await db.prepare("DELETE FROM members").run();
  await db.prepare("DELETE FROM rate_limits").run();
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

async function signInOwner(): Promise<void> {
  await req("/demo/signin", { email: "sam@example.org" });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  sent = [];
}

const join = (over: Record<string, string> = {}) =>
  req("/demo/join", {
    name: "Maria",
    email: "Maria@Example.org ",
    help: "I can bring dog food on Saturdays.",
    ...over,
  });

async function members() {
  return (await db.prepare("SELECT * FROM members ORDER BY created_at").all()).results;
}

describe("checkJoin", () => {
  it("cleans up name, email and note", () => {
    expect(checkJoin({ name: "  Maria   G ", email: " M@Example.org", helpNote: "  " })).toEqual({
      ok: true,
      value: { name: "Maria G", email: "m@example.org", helpNote: null },
    });
  });
  it("needs a name and an email, with limits", () => {
    const r = checkJoin({ name: " ", email: "nope", helpNote: "x".repeat(501) });
    expect(r.ok ? [] : r.errors.map((e) => e.field)).toEqual(["name", "email", "help"]);
    const long = checkJoin({ name: "x".repeat(61), email: "a@b.co", helpNote: "" });
    expect(long.ok ? [] : long.errors.map((e) => e.field)).toEqual(["name"]);
  });
  it("the owner's email names the person, quotes their note and links to review", () => {
    const m = joinRequestEmail({
      to: "o@x.org",
      displayName: "Sam & Pepper",
      requesterName: "Maria",
      requesterEmail: "m@example.org",
      helpNote: null,
      reviewUrl: "https://x/demo/edit#team",
    });
    expect(m.subject).toBe("Maria asked to join your support team");
    expect(m.text).toContain(
      "Maria (m@example.org) asked to join the support team for Sam & Pepper.",
    );
    expect(m.text).toContain("They didn't say how they'd like to help.");
    expect(m.text).toContain("Approve or decline: https://x/demo/edit#team");
  });
});

describe("the public page and the join form", () => {
  it("the profile page links to the join form", async () => {
    const body = await (await req("/demo")).text();
    expect(body).toContain('<h2 id="join-h">Join the support team</h2>');
    expect(body).toContain('href="/demo/join"');
  });

  it("the form explains approval and privacy, with a hidden honeypot", async () => {
    const body = await (await req("/demo/join")).text();
    expect(body).toContain("<h1>Join the support team for Sam &amp; Pepper</h1>");
    expect(body).toContain("Sam approves every member.");
    expect(body).toContain("never by other members or on the page");
    expect(body).toMatch(
      /<div class="visually-hidden" aria-hidden="true">.*name="website" tabindex="-1"/s,
    );
  });

  it("404s for hidden or unknown profiles", async () => {
    expect((await req("/nobody/join")).status).toBe(404);
    await db.prepare("UPDATE profiles SET status = 'hidden' WHERE slug = 'demo'").run();
    expect((await req("/demo/join")).status).toBe(404);
    await db.prepare("UPDATE profiles SET status = 'active' WHERE slug = 'demo'").run();
  });
});

describe("asking to join", () => {
  it("records a pending request and emails the owner's help address, never the requester", async () => {
    const res = await join();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(
      "Your request to join the support team for Sam &amp; Pepper is in.",
    );
    const [m] = await members();
    expect(m).toMatchObject({
      email: "maria@example.org",
      display_name: "Maria",
      status: "pending",
      help_note: "I can bring dog food on Saturdays.",
    });
    expect(m?.id).toMatch(/^m-[A-Za-z0-9_-]{16}$/);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("sam@example.org"); // the demo profile's contact_email
    expect(sent[0]?.text).toContain("https://unhoused-help.app/demo/team#team");
  });

  it("asking twice answers the same and doesn't duplicate or re-email", async () => {
    const first = await (await join()).text();
    const second = await (await join({ name: "Someone else" })).text();
    expect(second).toBe(first);
    expect(await members()).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("shows field errors and keeps what was typed", async () => {
    const res = await join({ email: "not-an-email", name: "<b>Maria</b>" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain('id="join-email" name="email" type="email" value="not-an-email"');
    expect(body).toContain('aria-describedby="join-email-msg" aria-invalid="true"');
    expect(body).toContain("&lt;b&gt;Maria&lt;/b&gt;");
    expect(await members()).toHaveLength(0);
  });

  it("the honeypot quietly drops bots", async () => {
    const res = await join({ website: "http://spam.example" });
    expect(res.status).toBe(200);
    expect(await members()).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("rate-limits per IP and per email", async () => {
    for (let i = 0; i < JOIN_LIMITS.perIpPerHour; i++)
      await join({ email: `p${String(i)}@example.org` });
    expect((await join({ email: "late@example.org" })).status).toBe(429);
    ip = "198.51.100.1";
    await db.prepare("DELETE FROM members").run();
    for (let i = 0; i < JOIN_LIMITS.perEmailPerDay; i++) {
      ip = `198.51.100.${String(i + 2)}`;
      await join({ email: "same@example.org" });
    }
    ip = "198.51.100.99";
    expect((await join({ email: "same@example.org" })).status).toBe(429);
  });

  it("refuses cross-site posts", async () => {
    const res = await req(
      "/demo/join",
      { name: "M", email: "m@example.org" },
      { "Sec-Fetch-Site": "cross-site" },
    );
    expect(res.status).toBe(403);
  });

  it("still works if the owner email fails to send", async () => {
    env.EMAIL = { send: () => Promise.reject(new Error("down")) };
    const spy = console.error;
    console.error = () => undefined;
    const res = await join();
    console.error = spy;
    expect(res.status).toBe(200);
    expect(await members()).toHaveLength(1);
    env.EMAIL = {
      send: (m: { to: string; subject: string; text: string }) => {
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    } as unknown as SendEmail;
  });
});

describe("the owner reviews requests", () => {
  async function pendingId(): Promise<string> {
    await join();
    return String((await members())[0]?.id);
  }

  it("the Team tab shows requests with Approve / Decline and the requester's email", async () => {
    await pendingId();
    await signInOwner();
    const body = await (await req("/demo/team")).text();
    expect(body).toContain("1 person wants to join.");
    expect(body).toContain("<strong>Maria</strong> &lt;maria@example.org&gt;");
    expect(body).toContain('<p class="quote">I can bring dog food on Saturdays.</p>');
    expect(body).toMatch(/aria-label="Approve Maria">Approve</);
    // Requests come first on the Team tab, and the tab shows a count.
    expect(body.indexOf('id="team"')).toBeLessThan(body.indexOf('id="updates-h"'));
    expect(body).toMatch(/Team<span class="count"><span class="visually-hidden">, <\/span>1</);
    // The Needs page no longer has them.
    expect(await (await req("/demo/edit")).text()).not.toContain('id="team"');
  });

  it("approve makes them active; remove deletes them and their sessions", async () => {
    const id = await pendingId();
    await signInOwner();
    const res = await req("/demo/team", { op: `approve:${id}` });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo/team?team=welcomed#team");
    expect((await members())[0]).toMatchObject({ status: "active" });
    // Approving sends the new member a welcome note pointing at the team page.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("maria@example.org");
    expect(sent[0]?.text).toContain("https://unhoused-help.app/demo/team");
    expect(await (await req("/demo/team?team=welcomed")).text()).toContain("Welcome email sent.");
    expect(await (await req("/demo/team")).text()).toContain("On the team (1)");

    await db
      .prepare(
        "INSERT INTO sessions (token_hash, profile_id, member_id, created_at, expires_at) VALUES ('h', 'demo-profile', ?, 0, 9999999999999)",
      )
      .bind(id)
      .run();
    await req("/demo/team", { op: `remove:${id}` });
    expect(await members()).toHaveLength(0);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE member_id = ?").bind(id).first(),
    ).toEqual({ n: 0 });
  });

  it("decline deletes the request entirely", async () => {
    const id = await pendingId();
    await signInOwner();
    await req("/demo/team", { op: `decline:${id}` });
    expect(await members()).toHaveLength(0);
  });

  it("decline can't delete an active member and remove can't touch a pending one", async () => {
    const id = await pendingId();
    await signInOwner();
    await req("/demo/team", { op: `remove:${id}` });
    expect(await members()).toHaveLength(1);
    await req("/demo/team", { op: `approve:${id}` });
    await req("/demo/team", { op: `decline:${id}` });
    expect((await members())[0]).toMatchObject({ status: "active" });
  });

  it("only the signed-in owner can act, from this site", async () => {
    const id = await pendingId();
    expect((await req("/demo/team", { op: `approve:${id}` })).headers.get("Location")).toBe(
      "/demo/signin",
    );
    await signInOwner();
    expect(
      (await req("/demo/team", { op: `approve:${id}` }, { "Sec-Fetch-Site": "cross-site" })).status,
    ).toBe(403);
    // GET is the team page now (PR 10); member management still needs the owner.
    expect((await req("/demo/team")).status).toBe(200);
    await db.prepare("UPDATE sessions SET member_id = 'm-someone'").run();
    expect((await req("/demo/team", { op: `approve:${id}` })).headers.get("Location")).toBe(
      "/demo/signin",
    );
    expect((await members())[0]).toMatchObject({ status: "pending" });
  });

  it("an owner can't act on another profile's members, and junk ops do nothing", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-AAAAAAAAAAAAAAAA', 'other', 'x@example.org', 'X', 'pending', 0)",
      )
      .run();
    await signInOwner();
    await req("/demo/team", { op: "approve:m-AAAAAAAAAAAAAAAA" });
    await req("/demo/team", { op: "approve:' OR 1=1 --" });
    await req("/demo/team", {});
    expect((await members())[0]).toMatchObject({ status: "pending" });
  });
});
