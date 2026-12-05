import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { THANKS_LIMITS } from "../src/worker/thanks.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

/**
 * Edges of the request handlers that other tests don't reach: unknown actions, odd methods,
 * a missing email binding, and limits. Each one checks what a person would see, and that
 * nothing changed when nothing should.
 */

const ORIGIN = "https://unhoused-help.app";
const MARIA = "m-Maria00000000000";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";
let ip = "198.19.1.1";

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
  ip = `198.19.1.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of [
    "claims",
    "messages",
    "direct_messages",
    "thanks",
    "members",
    "sessions",
    "login_tokens",
    "rate_limits",
  ]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db
    .prepare(
      "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES (?, 'demo-profile', 'maria@example.org', 'Maria', 'active', 1)",
    )
    .bind(MARIA)
    .run();
});

function req(path: string, form?: Record<string, string>, e: Env = env, method?: string) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip });
  if (cookie) h.set("Cookie", cookie);
  const init: RequestInit = form
    ? { method: "POST", body: new URLSearchParams(form), headers: h }
    : { method: method ?? "GET", headers: h };
  return handle(new Request(`${ORIGIN}${path}`, init), e);
}
async function signIn(email: string): Promise<void> {
  cookie = "";
  await req("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  sent = [];
}
const count = async (table: string) =>
  (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;

describe("unknown actions change nothing and send you back", () => {
  it("Your data: an op that isn't download or delete goes back to the page", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/data", { op: "nonsense" });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo/data");
    expect((await req("/demo")).status).toBe(200); // the page is still there
  });

  it("Messages: an op that isn't send or delete goes back to the conversation", async () => {
    await signIn("sam@example.org");
    const res = await req(`/demo/messages?with=${MARIA}`, { op: "nonsense", body: "Hello" });
    expect(res.headers.get("Location")).toBe(`/demo/messages?with=${MARIA}`);
    expect(await count("direct_messages")).toBe(0);
  });
});

describe("odd addresses and methods", () => {
  it("an unsubscribe link for a page that doesn't exist is a plain 404", async () => {
    const token = "x".repeat(43);
    expect((await req(`/nobody-here/unsubscribe?t=${token}`)).status).toBe(404);
    expect((await req(`/nobody-here/unsubscribe?t=${token}`, {})).status).toBe(404);
  });

  it("/start answers GET and POST only", async () => {
    for (const method of ["PUT", "DELETE", "PATCH"]) {
      const res = await req("/start", undefined, env, method);
      expect(res.status, method).toBe(405);
    }
  });
});

describe("the team page", () => {
  it("a claim still counts when email isn't set up, with no alert tried and no error logged", async () => {
    const noEmail: Env = { DB: db };
    await signIn("maria@example.org");
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const res = await req("/demo/team", { op: "claim:demo-n4" }, noEmail);
      expect(res.headers.get("Location")).toBe("/demo/team?done=claimed#needs-h");
      expect(await count("claims")).toBe(1);
      expect(sent).toHaveLength(0);
      // Without the guard, the send fails inside a try/catch: the claim still works, but every
      // claim logs a false "failed to send" and uses up the owner's daily alert allowance.
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });

  it("says how many members an update was emailed to, and ignores a made-up count", async () => {
    await signIn("sam@example.org");
    const page = async (q: string) => (await req(`/demo/team?done=posted${q}`)).text();
    expect(await page("&emailed=2")).toContain("Update posted and emailed to 2 members.");
    for (const junk of ["&emailed=1000", "&emailed=two", "&emailed=%3Cb%3E", ""]) {
      const body = await page(junk);
      expect(body, junk).toContain("Posted.");
      expect(body, junk).not.toContain("emailed to");
    }
  });

  it("the owner's cards stop at the daily limit, and say so", async () => {
    await signIn("sam@example.org");
    const card = { op: "send-card", member: MARIA, need: "general" };
    for (let i = 0; i < THANKS_LIMITS.perProfilePerDay; i++) {
      expect((await req("/demo/team", card)).headers.get("Location")).toBe(
        "/demo/team?done=card-sent",
      );
    }
    const over = await req("/demo/team", card);
    expect(over.headers.get("Location")).toBe("/demo/team?done=card-limit");
    expect(await count("thanks")).toBe(THANKS_LIMITS.perProfilePerDay);
    expect(await (await req("/demo/team?done=card-limit")).text()).toContain(
      "That&#39;s a lot of cards today. Try again tomorrow.",
    );
  });
});
