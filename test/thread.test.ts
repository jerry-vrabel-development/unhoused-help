import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { toString } from "../src/core/html.js";
import {
  THREAD_LIMITS,
  checkMessage,
  formatWhen,
  linkify,
  messageWarningKey,
  ownerFirstName,
  updateEmail,
  welcomeEmail,
} from "../src/core/thread.js";
import { type Env, handle } from "../src/worker/index.js";
import { THREAD_RATE } from "../src/worker/thread.js";
import { makeDb } from "./helpers/db.js";

describe("thread rules", () => {
  it("rejects empty and too-long messages, and trims", () => {
    expect(checkMessage("   \n ")).toEqual({ ok: false, error: "Write something first." });
    const long = checkMessage("x".repeat(THREAD_LIMITS.body + 1));
    expect(long.ok).toBe(false);
    expect(checkMessage("  hi there \r\n")).toEqual({ ok: true, body: "hi there", warnings: [] });
  });

  it("warns (never blocks) on phone numbers, addresses, times and routines, once each", () => {
    const r = checkMessage(
      "Call 312-555-0142 or 773 555 0199, meet at 1200 W Morse Ave at 7pm every morning",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.warnings.map((w) => w.code).sort()).toEqual([
      "phone",
      "routine",
      "street_address",
      "time_of_day",
    ]);
    expect(messageWarningKey(r.warnings)).toBe("phone,routine,street_address,time_of_day");
  });

  it("links https URLs only, escapes everything, and leaves sentence punctuation out", () => {
    const out = toString(
      linkify(
        'See https://example.org/a?b=1&c=2. Not http://x.org or javascript:alert(1) <b>"hi"</b>',
      ),
    );
    expect(out).toContain(
      '<a href="https://example.org/a?b=1&amp;c=2" rel="nofollow noopener noreferrer">https://example.org/a?b=1&amp;c=2</a>.',
    );
    expect(out).not.toContain('href="http://');
    expect(out).not.toContain('href="javascript');
    expect(out).toContain("&lt;b&gt;&quot;hi&quot;&lt;/b&gt;");
    expect(toString(linkify("just https:// nothing"))).toBe("just https:// nothing");
  });

  it("formats times in the profile's zone, and names the owner", () => {
    expect(formatWhen(Date.UTC(2026, 11, 1, 21, 7), "America/Chicago")).toBe("Dec 1, 3:07 PM");
    expect(ownerFirstName("Jerry & Bash")).toBe("Jerry");
    expect(ownerFirstName("Sam")).toBe("Sam");
  });

  it("welcome and update emails say who sees what and how to stop", () => {
    const w = welcomeEmail({
      to: "m@example.org",
      memberName: "Maria",
      displayName: "Sam & Pepper",
      pageAddress: "unhoused-help.app/demo",
      teamUrl: "https://unhoused-help.app/demo/team",
    });
    expect(w.subject).toBe("You're on the support team for Sam & Pepper");
    expect(w.text).toContain("Sam added you to the support team at unhoused-help.app/demo.");
    expect(w.text).toContain("https://unhoused-help.app/demo/team");
    expect(w.text).toContain("never emails");
    const u = updateEmail({
      to: "m@example.org",
      displayName: "Sam & Pepper",
      body: "Got a job interview Thursday!",
      teamUrl: "https://unhoused-help.app/demo/team",
      unsubscribeUrl: "https://unhoused-help.app/demo/unsubscribe?t=abc",
    });
    expect(u.subject).toBe("Update from Sam (support team)");
    expect(u.text.startsWith("Got a job interview Thursday!")).toBe(true);
    expect(u.text).toContain("Stop these emails: https://unhoused-help.app/demo/unsubscribe?t=abc");
    expect(u.text).toContain("You stay on the team");
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";
let ip = "198.51.100.1";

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

const MARIA = "m-Maria00000000000";
const LEE = "m-Lee0000000000000";
const PAT = "m-Pat0000000000000";

beforeEach(async () => {
  sent = [];
  cookie = "";
  ip = `198.51.100.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of ["messages", "members", "sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  const add = db.prepare(
    "INSERT INTO members (id, profile_id, email, display_name, status, created_at, email_updates) VALUES (?, 'demo-profile', ?, ?, ?, ?, ?)",
  );
  await db.batch([
    add.bind(MARIA, "maria@example.org", "Maria", "active", 1, 1),
    add.bind(LEE, "lee@example.org", "Lee", "active", 2, 0),
    add.bind(PAT, "pat@example.org", "Pat", "pending", 3, 1),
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

/** Signs in through the real email-link flow. Returns where sign-in sent them. */
async function signIn(email: string): Promise<string | null> {
  cookie = "";
  sent = [];
  await req("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1];
  if (token === undefined) return null;
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  sent = [];
  return res.headers.get("Location");
}

const page = async () => (await req("/demo/team")).text();
const post = (body: string, extra: Record<string, string> = {}) =>
  req("/demo/team", { op: "post", body, ...extra });
const ids = async () =>
  (
    await db.prepare("SELECT id, member_id FROM messages ORDER BY created_at").all<{
      id: string;
      member_id: string | null;
    }>()
  ).results;

describe("member sign-in", () => {
  it("approved members get a link and land on the team page; the owner lands on Home", async () => {
    expect(await signIn("maria@example.org")).toBe("/demo/team");
    expect(await signIn("sam@example.org")).toBe("/demo/home");
  });

  it("pending members and strangers get no link, but the same answer", async () => {
    for (const email of ["pat@example.org", "nobody@example.org"]) {
      const res = await req("/demo/signin", { email });
      expect(await res.text()).toContain("If that email belongs to this page");
      expect(sent).toHaveLength(0);
    }
  });

  it("someone removed after asking for a link can't use it", async () => {
    await req("/demo/signin", { email: "maria@example.org" });
    const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
    await db.prepare("DELETE FROM members WHERE id = ?").bind(MARIA).run();
    const res = await req("/demo/signin", { token });
    expect(res.status).toBe(400);
    expect(res.headers.get("Set-Cookie")).toBeNull();
  });

  it("members can't open the editor or send thank-you cards", async () => {
    await signIn("maria@example.org");
    expect((await req("/demo/edit")).headers.get("Location")).toBe("/demo/team");
    expect((await req("/demo/edit", { intro: "hacked" })).headers.get("Location")).toBe(
      "/demo/team",
    );
    expect((await req("/demo/thanks", { name: "x" })).headers.get("Location")).toBe("/demo/team");
  });
});

describe("the team page", () => {
  it("needs a signed-in owner or active member", async () => {
    expect((await req("/demo/team")).headers.get("Location")).toBe("/demo/signin");
    await signIn("maria@example.org");
    await db.prepare("UPDATE members SET status = 'pending' WHERE id = ?").bind(MARIA).run();
    expect((await req("/demo/team")).headers.get("Location")).toBe("/demo/signin");
  });

  it("shows members' names to each other, never emails or pending people", async () => {
    await signIn("maria@example.org");
    const body = await page();
    expect(body).toContain("<h1>Support team for Sam &amp; Pepper</h1>");
    expect(body).toContain("Signed in as Maria.");
    expect(body).toContain("Everything here is seen by Sam and 2 members.");
    expect(body).toContain("<li>Lee</li>");
    expect(body).not.toContain("@example.org");
    expect(body).not.toContain("Pat");
    expect(body).toContain("Leave the team");
    expect(body).not.toContain('name="update"');
  });

  it("posts a message, escaped, newest first, with the author's name", async () => {
    await signIn("maria@example.org");
    const res = await post("I can do laundry <script>x</script>");
    expect(res.headers.get("Location")).toBe("/demo/team?done=posted");
    await post("Second one");
    const body = await page();
    expect(body).toContain("I can do laundry &lt;script&gt;x&lt;/script&gt;");
    expect(body).not.toContain("<script>x");
    expect(body.indexOf("Second one")).toBeLessThan(body.indexOf("I can do laundry"));
    expect(body).toContain("<strong>Maria</strong>");
  });

  it("warns about a phone number and posts only after 'Post anyway' for those exact warnings", async () => {
    await signIn("maria@example.org");
    const first = await post("Text me at 312-555-0142");
    expect(first.status).toBe(400);
    const html = await first.text();
    expect(html).toContain("This looks like a phone number.");
    expect(html).toContain("Post anyway");
    expect(html).toContain('<input type="hidden" name="confirm" value="phone">');
    expect(html).toContain("Text me at 312-555-0142</textarea>");
    expect(await ids()).toHaveLength(0);
    // A confirmation for different warnings doesn't count.
    expect((await post("Text me at 312-555-0142 at 7pm", { confirm: "phone" })).status).toBe(400);
    expect((await post("Text me at 312-555-0142", { confirm: "phone" })).status).toBe(303);
    expect(await ids()).toHaveLength(1);
  });

  it("an owner update is pinned and emailed to active members who want it", async () => {
    await signIn("sam@example.org");
    expect(await page()).toContain('name="update"');
    const res = await post("Interview Thursday, wish me luck", { update: "1" });
    expect(res.headers.get("Location")).toBe("/demo/team?done=posted&emailed=1");
    expect(sent.map((m) => m.to)).toEqual(["maria@example.org"]); // Lee turned them off; Pat is pending
    expect(sent[0]?.subject).toBe("Update from Sam (support team)");
    const body = await (await req("/demo/team?done=posted&emailed=1")).text();
    expect(body).toContain("Update posted and emailed to 1 member.");
    const updates = body.slice(body.indexOf('id="updates-h"'), body.indexOf('id="post-h"'));
    expect(updates).toContain("Interview Thursday, wish me luck");
    expect(updates).toContain("<strong>Sam</strong> (page owner)");
  });

  it("members can't post updates", async () => {
    await signIn("maria@example.org");
    await post("Pin me", { update: "1" });
    expect(sent).toHaveLength(0);
    expect(await db.prepare("SELECT kind FROM messages").first<{ kind: string }>()).toEqual({
      kind: "message",
    });
  });

  it("members delete only their own posts; the owner can delete any", async () => {
    await signIn("lee@example.org");
    await post("Lee's note");
    await signIn("maria@example.org");
    await post("Maria's note");
    const [lee, maria] = await ids();
    await req("/demo/team", { op: `delete-post:${lee?.id ?? ""}` });
    expect(await ids()).toHaveLength(2);
    expect(await page()).toContain('aria-label="Delete message from');
    await req("/demo/team", { op: `delete-post:${maria?.id ?? ""}` });
    expect((await ids()).map((r) => r.member_id)).toEqual([LEE]);
    await signIn("sam@example.org");
    await req("/demo/team", { op: `delete-post:${lee?.id ?? ""}` });
    expect(await ids()).toHaveLength(0);
  });

  it("members turn update emails off and on", async () => {
    await signIn("maria@example.org");
    expect((await req("/demo/team", { op: "emails-off" })).headers.get("Location")).toBe(
      "/demo/team?done=emails-off",
    );
    expect(await (await req("/demo/team?done=emails-off")).text()).toContain(
      "Update emails from Sam are <strong>off</strong>.",
    );
    await req("/demo/team", { op: "emails-on" });
    expect(
      await db.prepare("SELECT email_updates AS e FROM members WHERE id = ?").bind(MARIA).first(),
    ).toEqual({ e: 1 });
  });

  it("leaving needs the checkbox, then deletes details and sessions; posts show as Former member", async () => {
    await signIn("maria@example.org");
    await post("Glad to help");
    expect((await req("/demo/team", { op: "leave" })).status).toBe(303);
    expect(
      await db.prepare("SELECT id FROM members WHERE id = ?").bind(MARIA).first(),
    ).not.toBeNull();
    const res = await req("/demo/team", { op: "leave", sure: "1" });
    expect(res.status).toBe(200);
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect(await db.prepare("SELECT id FROM members WHERE id = ?").bind(MARIA).first()).toBeNull();
    expect(
      await db
        .prepare("SELECT COUNT(*) AS n FROM sessions WHERE member_id = ?")
        .bind(MARIA)
        .first(),
    ).toEqual({ n: 0 });
    expect((await req("/demo/team")).headers.get("Location")).toBe("/demo/signin");
    await signIn("sam@example.org");
    const body = await page();
    expect(body).toContain("<strong>Former member</strong>");
    expect(body).toContain("Glad to help");
    expect(body).not.toContain("Maria");
  });

  it("members can't manage the team, and posts from another site are refused", async () => {
    await signIn("maria@example.org");
    expect((await req("/demo/team", { op: `remove:${LEE}` })).headers.get("Location")).toBe(
      "/demo/team",
    );
    expect((await req("/demo/team", { op: `approve:${PAT}` })).status).toBe(303);
    expect(
      await db.prepare("SELECT COUNT(*) AS n FROM members WHERE status = 'active'").first(),
    ).toEqual({ n: 2 });
    expect(
      (await req("/demo/team", { op: "post", body: "csrf" }, { "Sec-Fetch-Site": "cross-site" }))
        .status,
    ).toBe(403);
  });

  it("the owner can send the welcome email again, a few times a day at most", async () => {
    await signIn("sam@example.org");
    for (let i = 0; i < 3; i++) {
      expect((await req("/demo/team", { op: `welcome:${LEE}` })).headers.get("Location")).toBe(
        "/demo/team?team=welcomed#team",
      );
    }
    expect(sent.map((m) => m.to)).toEqual(Array(3).fill("lee@example.org"));
    expect((await req("/demo/team", { op: `welcome:${LEE}` })).headers.get("Location")).toBe(
      "/demo/team?team=not-sent#team",
    );
    // Not for pending people.
    expect((await req("/demo/team", { op: `welcome:${PAT}` })).headers.get("Location")).toBe(
      "/demo/team#team",
    );
    expect(await (await req("/demo/team")).text()).toContain("Send welcome email");
  });

  it("limits posts per hour", async () => {
    await signIn("maria@example.org");
    for (let i = 0; i < THREAD_RATE.postsPerHour; i++) await post(`note ${String(i)}`);
    const res = await post("one too many");
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("a lot of posts in an hour.");
  });

  it("keeps each profile's thread to itself", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO messages (id, profile_id, member_id, kind, body, created_at) VALUES ('p-OtherOtherOther', 'other', NULL, 'message', 'secret elsewhere', 1)",
      )
      .run();
    await signIn("sam@example.org");
    expect(await page()).not.toContain("secret elsewhere");
    await req("/demo/team", { op: "delete-post:p-OtherOtherOther" });
    expect(await ids()).toHaveLength(1);
    // A demo session doesn't work on the other profile.
    expect((await req("/other/team")).headers.get("Location")).toBe("/other/signin");
  });
});
