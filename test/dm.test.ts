import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { DM_RATE } from "../src/worker/dm.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
const MARIA = "m-Maria00000000000";
const LEE = "m-Lee0000000000000";
const PAT = "m-Pat0000000000000";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; text: string }[] = [];
let cookie = "";
let ip = "198.18.0.1";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  dispose = made.dispose;
  env = {
    DB: db,
    EMAIL: {
      send: (m: { to: string; text: string }) => {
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
  ip = `198.18.0.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of ["direct_messages", "members", "sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  const add = db.prepare(
    "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES (?, 'demo-profile', ?, ?, ?, ?)",
  );
  await db.batch([
    add.bind(MARIA, "maria@example.org", "Maria", "active", 1),
    add.bind(LEE, "lee@example.org", "Lee", "active", 2),
    add.bind(PAT, "pat@example.org", "Pat", "pending", 3),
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
const text = async (path: string) => (await req(path)).text();
const toMaria = (body: string, extra: Record<string, string> = {}) =>
  req(`/demo/messages?with=${MARIA}`, { op: "send", body, ...extra });
const toOwner = (body: string, extra: Record<string, string> = {}) =>
  req("/demo/messages", { op: "send", body, ...extra });
const rows = async () =>
  (
    await db
      .prepare(
        "SELECT id, member_id, from_owner, body, read_at FROM direct_messages ORDER BY created_at, rowid",
      )
      .all<{
        id: string;
        member_id: string;
        from_owner: number;
        body: string;
        read_at: number | null;
      }>()
  ).results;
const unreadBadge = /Messages<span class="count"><span class="visually-hidden">, <\/span>(\d+)</;

describe("private messages", () => {
  it("the owner's inbox lists active members only, by name", async () => {
    await signIn("sam@example.org");
    const inbox = await text("/demo/messages");
    expect(inbox).toContain("<h1>Messages</h1>");
    expect(inbox).toContain(`<a href="/demo/messages?with=${MARIA}"><strong>Maria</strong></a>`);
    expect(inbox).toContain("<strong>Lee</strong>");
    expect(inbox).not.toContain("Pat");
    expect(inbox).not.toContain("@example.org");
    expect(inbox).toContain("No messages yet");
    expect(inbox).toContain('<a href="/demo/messages" aria-current="page">');
  });

  it("owner → member: the member sees an unread count, then the message, and the owner sees Seen", async () => {
    await signIn("sam@example.org");
    const res = await toMaria("Thank you for Saturday. Bash loved the walk.");
    expect(res.headers.get("Location")).toBe(`/demo/messages?with=${MARIA}&done=sent#dm-h`);
    expect(sent).toHaveLength(0); // no email
    expect(await text(`/demo/messages?with=${MARIA}`)).not.toContain("Seen");

    await signIn("maria@example.org");
    expect((await text("/demo/team")).match(unreadBadge)?.[1]).toBe("1");
    const convo = await text("/demo/messages");
    expect(convo).toContain("<h1>Messages with Sam</h1>");
    expect(convo).toContain("Thank you for Saturday. Bash loved the walk.");
    expect(convo).toContain("Private: only you and Sam can see this.");
    expect(convo).not.toMatch(unreadBadge); // reading it cleared the count
    expect((await rows())[0]?.read_at).not.toBeNull();

    await signIn("sam@example.org");
    expect(await text(`/demo/messages?with=${MARIA}`)).toContain(" · Seen");
  });

  it("member → owner: Home, the tab and the inbox show it until the owner opens it", async () => {
    await signIn("maria@example.org");
    expect((await toOwner("Can I bring a coat?")).headers.get("Location")).toBe(
      "/demo/messages?done=sent#dm-h",
    );
    await signIn("sam@example.org");
    const home = await text("/demo/home");
    expect(home).toContain('<a href="/demo/messages">1 new private message</a>');
    expect(home.match(unreadBadge)?.[1]).toBe("1");
    const inbox = await text("/demo/messages");
    expect(inbox).toContain("<strong>Maria</strong> · 1 new");
    expect(inbox).toContain("Can I bring a coat?");
    // Unread conversations come first.
    expect(inbox.indexOf("Maria")).toBeLessThan(inbox.indexOf("Lee"));
    await text(`/demo/messages?with=${MARIA}`);
    expect(await text("/demo/home")).not.toContain("new private message");
  });

  it("members only ever see their own conversation", async () => {
    await signIn("sam@example.org");
    await toMaria("For Maria only");
    await signIn("lee@example.org");
    // Lee can't pick someone else's conversation: ?with is ignored for members.
    const page = await text(`/demo/messages?with=${MARIA}`);
    expect(page).toContain("<h1>Messages with Sam</h1>");
    expect(page).not.toContain("For Maria only");
    await req(`/demo/messages?with=${MARIA}`, { op: "send", body: "hi" });
    expect((await rows()).at(-1)).toMatchObject({ member_id: LEE, from_owner: 0 });
    expect((await rows())[0]?.read_at).toBeNull(); // Maria's stays unread
  });

  it("the owner can't open a conversation with a pending, unknown or other profile's member", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Other00000000000', 'other', 'x@example.org', 'X', 'active', 1)",
      )
      .run();
    await signIn("sam@example.org");
    for (const id of [PAT, "m-Other00000000000", "m-nobody0000000000", "../x"]) {
      expect((await req(`/demo/messages?with=${id}`)).headers.get("Location")).toBe(
        "/demo/messages",
      );
      await req(`/demo/messages?with=${id}`, { op: "send", body: "hello" });
    }
    expect(await rows()).toHaveLength(0);
  });

  it("each person deletes only what they sent", async () => {
    await signIn("sam@example.org");
    await toMaria("from Sam");
    await signIn("maria@example.org");
    await toOwner("from Maria");
    const [fromSam, fromMaria] = await rows();
    await req("/demo/messages", { op: `delete-dm:${fromSam?.id ?? ""}` });
    expect(await rows()).toHaveLength(2);
    expect(await text("/demo/messages")).toContain('aria-label="Delete your message from');
    await req("/demo/messages", { op: `delete-dm:${fromMaria?.id ?? ""}` });
    expect((await rows()).map((r) => r.body)).toEqual(["from Sam"]);
    await signIn("sam@example.org");
    await req(`/demo/messages?with=${MARIA}`, { op: `delete-dm:${fromSam?.id ?? ""}` });
    expect(await rows()).toHaveLength(0);
  });

  it("warns before sending a phone number, then sends after 'Send anyway'", async () => {
    await signIn("maria@example.org");
    const first = await toOwner("My cell is 312-555-0142");
    expect(first.status).toBe(400);
    const page = await first.text();
    expect(page).toContain("This looks like a phone number.");
    expect(page).toContain("Only Sam will see it.");
    expect(page).toContain("Send anyway");
    expect(await rows()).toHaveLength(0);
    expect((await toOwner("My cell is 312-555-0142", { confirm: "phone" })).status).toBe(303);
    expect(await rows()).toHaveLength(1);
  });

  it("escapes messages and links only https", async () => {
    await signIn("maria@example.org");
    await toOwner("<img src=x onerror=alert(1)> see https://example.org/a and javascript:alert(2)");
    const page = await text("/demo/messages");
    expect(page).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(page).toContain('<a href="https://example.org/a" rel="nofollow noopener noreferrer">');
    expect(page).not.toContain('href="javascript');
  });

  it("leaving or being removed deletes the private conversation", async () => {
    await signIn("sam@example.org");
    await toMaria("to Maria");
    await req(`/demo/messages?with=${LEE}`, { op: "send", body: "to Lee" });
    await signIn("maria@example.org");
    await req("/demo/team", { op: "leave", sure: "1" });
    expect((await rows()).map((r) => r.member_id)).toEqual([LEE]);
    await signIn("sam@example.org");
    await req("/demo/team", { op: `remove:${LEE}` });
    expect(await rows()).toHaveLength(0);
  });

  it("needs sign-in, a same-site post, and has a rate limit", async () => {
    expect((await req("/demo/messages")).headers.get("Location")).toBe("/demo/signin");
    await signIn("maria@example.org");
    expect(
      (await req("/demo/messages", { op: "send", body: "x" }, { "Sec-Fetch-Site": "cross-site" }))
        .status,
    ).toBe(403);
    for (let i = 0; i < DM_RATE.perHour; i++) await toOwner(`note ${String(i)}`);
    const res = await toOwner("one too many");
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("a lot of messages in an hour");
  });

  it("the Team tab links each member to a private conversation", async () => {
    await signIn("sam@example.org");
    expect(await text("/demo/team")).toContain(
      `<a href="/demo/messages?with=${MARIA}">Message Maria privately</a>`,
    );
  });
});
