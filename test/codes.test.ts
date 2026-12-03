import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CODE_TRIES_PER_EMAIL } from "../src/core/auth.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; text: string }[] = [];
let ip = "192.0.2.10";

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
  await db
    .prepare(
      "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Cod0000000000000', 'demo-profile', 'mem@example.org', 'Mem', 'active', 1)",
    )
    .run();
});
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  sent = [];
  ip = `192.0.2.${String(Math.floor(Math.random() * 250) + 1)}`;
  await db.batch([
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM login_tokens"),
    db.prepare("DELETE FROM rate_limits"),
  ]);
});

function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip });
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
async function ask(email: string): Promise<{ code: string; token: string; page: string }> {
  const page = await (await req("/demo/signin", { email })).text();
  const text = sent.at(-1)?.text ?? "";
  const code = (/with your email: (\d{3}) (\d{3})/.exec(text) ?? []).slice(1).join("");
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(text)?.[1] ?? "";
  return { code, token, page };
}

describe("signing in with a code", () => {
  it("the email has a code, and the page then offers the code form first, email filled in", async () => {
    const { code, page } = await ask("sam@example.org");
    expect(code).toMatch(/^\d{6}$/);
    expect(page).toContain("Open the link, or type the code below.");
    expect(page.indexOf('id="code-h"')).toBeLessThan(page.indexOf('for="email"'));
    expect(page).toContain(
      'id="code-email" name="email" type="email" autocomplete="email" value="sam@example.org"',
    );
    expect(page).toContain('autocomplete="one-time-code"');
  });

  it("works for the owner and for a member, typed with a space", async () => {
    const owner = await ask("sam@example.org");
    const res = await req("/demo/signin", {
      email: " Sam@Example.org ",
      code: `${owner.code.slice(0, 3)} ${owner.code.slice(3)}`,
    });
    expect(res.headers.get("Location")).toBe("/demo/home");
    expect(res.headers.get("Set-Cookie")).toContain("__Host-uh_session=");
    const member = await ask("mem@example.org");
    expect(
      (await req("/demo/signin", { email: "mem@example.org", code: member.code })).headers.get(
        "Location",
      ),
    ).toBe("/demo/team");
  });

  it("works once, and using it also uses up the link (and the other way round)", async () => {
    const a = await ask("sam@example.org");
    expect((await req("/demo/signin", { email: "sam@example.org", code: a.code })).status).toBe(
      303,
    );
    expect((await req("/demo/signin", { email: "sam@example.org", code: a.code })).status).toBe(
      400,
    );
    expect((await req("/demo/signin", { token: a.token })).status).toBe(400);
    const b = await ask("sam@example.org");
    expect((await req("/demo/signin", { token: b.token })).status).toBe(303);
    expect((await req("/demo/signin", { email: "sam@example.org", code: b.code })).status).toBe(
      400,
    );
  });

  it("only works with the email it was sent to", async () => {
    const { code } = await ask("sam@example.org");
    const res = await req("/demo/signin", { email: "mem@example.org", code });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain("That code didn&#39;t work.");
  });

  it(`allows ${String(CODE_TRIES_PER_EMAIL)} wrong tries per email, then not even the right code`, async () => {
    const { code } = await ask("sam@example.org");
    const wrong = code === "000000" ? "000001" : "000000";
    for (let i = 0; i < CODE_TRIES_PER_EMAIL; i++) {
      ip = `198.51.100.${String(i + 1)}`; // a new connection each time doesn't help
      expect((await req("/demo/signin", { email: "sam@example.org", code: wrong })).status).toBe(
        400,
      );
    }
    const res = await req("/demo/signin", { email: "sam@example.org", code });
    expect(res.status).toBe(429);
    expect(await res.text()).toContain("Too many tries");
  });

  it("one connection can't keep trying codes across many emails", async () => {
    const fixed = "203.0.113.200";
    ip = fixed;
    let last = 0;
    for (let i = 0; i < 31; i++) {
      last = (await req("/demo/signin", { email: `guess${String(i)}@example.org`, code: "123456" }))
        .status;
    }
    expect(last).toBe(429);
  });

  it("an expired code doesn't work, and a member removed since doesn't get in", async () => {
    const { code } = await ask("sam@example.org");
    await db.prepare("UPDATE login_tokens SET expires_at = 1").run();
    expect((await req("/demo/signin", { email: "sam@example.org", code })).status).toBe(400);
    const m = await ask("mem@example.org");
    await db.prepare("UPDATE members SET status = 'pending' WHERE id = 'm-Cod0000000000000'").run();
    expect((await req("/demo/signin", { email: "mem@example.org", code: m.code })).status).toBe(
      400,
    );
    await db.prepare("UPDATE members SET status = 'active' WHERE id = 'm-Cod0000000000000'").run();
  });

  it("junk is refused, and only a hash of the code is stored", async () => {
    const { code } = await ask("sam@example.org");
    for (const form of [
      { email: "sam@example.org", code: "12345" },
      { email: "not-an-email", code },
      { email: "sam@example.org", code: "abcdef" },
    ]) {
      expect((await req("/demo/signin", form)).status).toBe(400);
    }
    const row = await db.prepare("SELECT * FROM login_tokens").first();
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row?.code_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("links with punctuation stuck on the end", () => {
  it("go to the real page instead of a 404, keeping the query", async () => {
    const cases: [string, string][] = [
      ["/demo.", "/demo"],
      ["/demo/signin.", "/demo/signin"],
      ["/demo/signin%20", "/demo/signin"],
      ["/demo)", "/demo"],
      ["/demo/join!", "/demo/join"],
      ["/Demo/signin.,", "/demo/signin"],
      ["/demo/signin.?token=abc", "/demo/signin?token=abc"],
      ["/privacy.", "/privacy"],
    ];
    for (const [from, to] of cases) {
      const res = await req(from);
      expect(res.status, from).toBe(301);
      expect(res.headers.get("Location"), from).toBe(to);
    }
  });

  it("but not for subpages that don't exist, or for posts", async () => {
    // An unknown page gets tidied, then 404s like any unknown page.
    expect((await req("/nobody-here.")).headers.get("Location")).toBe("/nobody-here");
    expect((await req("/nobody-here")).status).toBe(404);
    expect((await req("/demo/nope.")).status).toBe(404);
    expect((await req("/demo.", { email: "x" })).status).toBe(405);
  });
});
