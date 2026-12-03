import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_COOKIE } from "../src/core/auth.js";
import { type Env, MAIL_FROM, handle } from "../src/worker/index.js";
import { LIMITS } from "../src/worker/auth.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
const OWNER = "sam@example.org"; // demo seed owner_email

interface Sent {
  from: unknown;
  to: string;
  subject: string;
  text: string;
}
let sent: Sent[];
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  dispose = made.dispose;
});
afterAll(async () => {
  await dispose();
});
beforeEach(async () => {
  sent = [];
  await db.prepare("DELETE FROM rate_limits").run();
  env = {
    DB: db,
    EMAIL: {
      send: (m: Sent) => {
        sent.push(m);
        return Promise.resolve({ messageId: "x" });
      },
    } as unknown as SendEmail,
  };
});

function post(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return handle(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      body: new URLSearchParams(fields),
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.7", ...headers },
    }),
    env,
  );
}
const get = (path: string, headers: Record<string, string> = {}) =>
  handle(new Request(`${ORIGIN}${path}`, { headers }), env);

function linkToken(): string {
  const text = sent.at(-1)?.text ?? "";
  const m = /\?token=([A-Za-z0-9_-]{43})/.exec(text);
  if (!m?.[1]) throw new Error("no link in email");
  return m[1];
}
function cookieFrom(res: Response): string {
  const c = res.headers.get("Set-Cookie") ?? "";
  return c.split(";")[0] ?? "";
}

describe("sign-in form", () => {
  it("shows an email form", async () => {
    const res = await get("/demo/signin");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.text();
    expect(body).toContain('<form method="post" action="/demo/signin">');
    expect(body).toContain('type="email"');
  });

  it("404s for an unknown profile", async () => {
    expect((await get("/nobody/signin")).status).toBe(404);
  });
});

describe("asking for a link", () => {
  it("emails the owner a link from no-reply@unhoused-help.app", async () => {
    const res = await post("/demo/signin", { email: "  SAM@example.org " });
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("If that email belongs to this page");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.from).toEqual(MAIL_FROM);
    expect(sent[0]?.to).toBe(OWNER);
    expect(sent[0]?.text).toContain("https://unhoused-help.app/demo/signin?token=");
  });

  it("looks exactly the same for an email that isn't the owner's, and sends nothing", async () => {
    const owner = await (await post("/demo/signin", { email: OWNER })).text();
    sent = [];
    const stranger = await (await post("/demo/signin", { email: "someone@example.org" })).text();
    // Identical apart from echoing back what each person typed.
    expect(stranger.replaceAll("someone@example.org", "EMAIL")).toBe(
      owner.replaceAll(OWNER, "EMAIL"),
    );
    expect(sent).toHaveLength(0);
  });

  it("stores only a hash of the token", async () => {
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    const rows = await db
      .prepare("SELECT token_hash FROM login_tokens")
      .all<{ token_hash: string }>();
    expect(rows.results.some((r) => r.token_hash === token)).toBe(false);
    expect(rows.results.every((r) => /^[0-9a-f]{64}$/.test(r.token_hash))).toBe(true);
  });

  it("rejects a malformed email", async () => {
    const res = await post("/demo/signin", { email: "not an email" });
    expect(res.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it("rate-limits per email", async () => {
    for (let i = 0; i < LIMITS.linkPerEmailPerHour; i++) {
      await post(
        "/demo/signin",
        { email: OWNER },
        { "CF-Connecting-IP": `198.51.100.${String(i)}` },
      );
    }
    const res = await post(
      "/demo/signin",
      { email: OWNER },
      { "CF-Connecting-IP": "198.51.100.99" },
    );
    expect(res.status).toBe(429);
    expect(sent).toHaveLength(LIMITS.linkPerEmailPerHour);
  });

  it("rate-limits per IP, storing only hashed keys", async () => {
    for (let i = 0; i < LIMITS.linkPerIpPerHour; i++) {
      await post("/demo/signin", { email: `x${String(i)}@example.org` });
    }
    expect((await post("/demo/signin", { email: "y@example.org" })).status).toBe(429);
    const keys = await db.prepare("SELECT key FROM rate_limits").all<{ key: string }>();
    expect(keys.results.map((r) => r.key).join(" ")).not.toContain("203.0.113.7");
    expect(keys.results.map((r) => r.key).join(" ")).not.toContain("example.org");
  });

  it("refuses posts from another site", async () => {
    const res = await post("/demo/signin", { email: OWNER }, { Origin: "https://evil.example" });
    expect(res.status).toBe(403);
    expect(sent).toHaveLength(0);
  });

  it("says email isn't set up when there's no binding in production", async () => {
    env = { DB: db };
    const res = await post("/demo/signin", { email: OWNER });
    expect(res.status).toBe(503);
  });

  it("shows the link on the page in local dev without email", async () => {
    env = { DB: db };
    const res = await handle(
      new Request("http://localhost:8787/demo/signin", {
        method: "POST",
        body: new URLSearchParams({ email: OWNER }),
        headers: { Origin: "http://localhost:8787" },
      }),
      env,
    );
    expect(await res.text()).toMatch(
      /href="http:\/\/localhost:8787\/demo\/signin\?token=[A-Za-z0-9_-]{43}"/,
    );
  });
});

describe("using the link", () => {
  it("GET shows a confirm button and does not spend the token", async () => {
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    for (let i = 0; i < 3; i++) {
      const res = await get(`/demo/signin?token=${token}`);
      expect(await res.text()).toContain(`<input type="hidden" name="token" value="${token}">`);
    }
    const res = await post("/demo/signin", { token });
    expect(res.status).toBe(303);
  });

  it("signs in once, sets a secure cookie and opens Home", async () => {
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    const res = await post("/demo/signin", { token });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo/home");
    expect(res.headers.get("Set-Cookie")).toMatch(
      new RegExp(
        `^${SESSION_COOKIE}=[A-Za-z0-9_-]{43}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Lax$`,
      ),
    );
    const home = await get("/demo/home", { Cookie: cookieFrom(res) });
    expect(home.status).toBe(200);
    expect(await home.text()).toContain("<h1>Hi Sam</h1>");

    const again = await post("/demo/signin", { token });
    expect(again.status).toBe(400);
    expect(await again.text()).toContain("expired or was already used");
  });

  it("rejects an expired token", async () => {
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    await db.prepare("UPDATE login_tokens SET expires_at = 0").run();
    expect((await post("/demo/signin", { token })).status).toBe(400);
  });

  it("rejects a token for a different profile", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    expect((await post("/other/signin", { token })).status).toBe(400);
  });

  it("rejects a token if the owner's email changed after it was sent", async () => {
    await post("/demo/signin", { email: OWNER });
    const token = linkToken();
    await db
      .prepare("UPDATE profiles SET owner_email = 'new@example.org' WHERE slug = 'demo'")
      .run();
    expect((await post("/demo/signin", { token })).status).toBe(400);
    await db.prepare("UPDATE profiles SET owner_email = ? WHERE slug = 'demo'").bind(OWNER).run();
  });

  it("rejects junk tokens and rate-limits sign-in attempts", async () => {
    expect((await post("/demo/signin", { token: "junk" })).status).toBe(400);
    for (let i = 1; i < LIMITS.signInPerIpPerHour; i++)
      await post("/demo/signin", { token: "junk" });
    expect((await post("/demo/signin", { token: "junk" })).status).toBe(429);
  });
});

describe("the editor and signing out", () => {
  async function signIn(): Promise<string> {
    await post("/demo/signin", { email: OWNER });
    return cookieFrom(await post("/demo/signin", { token: linkToken() }));
  }

  it("sends anyone without a session to sign in", async () => {
    for (const cookie of ["", `${SESSION_COOKIE}=${"a".repeat(43)}`, `${SESSION_COOKIE}=junk`]) {
      const res = await get("/demo/edit", { Cookie: cookie });
      expect(res.status).toBe(303);
      expect(res.headers.get("Location")).toBe("/demo/signin");
    }
  });

  it("a session for one profile doesn't open another", async () => {
    const cookie = await signIn();
    expect((await get("/other/edit", { Cookie: cookie })).status).toBe(303);
  });

  it("expired sessions don't work", async () => {
    const cookie = await signIn();
    await db.prepare("UPDATE sessions SET expires_at = 0").run();
    expect((await get("/demo/edit", { Cookie: cookie })).status).toBe(303);
  });

  it("a member session can't open the owner's editor", async () => {
    const cookie = await signIn();
    await db.prepare("UPDATE sessions SET member_id = 'm1'").run();
    expect((await get("/demo/edit", { Cookie: cookie })).status).toBe(303);
  });

  it("signing out deletes the session and clears the cookie", async () => {
    const cookie = await signIn();
    const res = await post("/demo/signout", {}, { Cookie: cookie });
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo");
    expect(res.headers.get("Set-Cookie")).toContain("Max-Age=0");
    expect((await get("/demo/edit", { Cookie: cookie })).status).toBe(303);
  });

  it("sign-out needs a same-site post", async () => {
    const cookie = await signIn();
    expect(
      (await post("/demo/signout", {}, { Cookie: cookie, Origin: "https://evil.example" })).status,
    ).toBe(403);
    expect((await get("/demo/signout", { Cookie: cookie })).status).toBe(405);
  });

  it("only GET, HEAD and form posts to sign-in/out are allowed", async () => {
    expect((await post("/demo", {})).status).toBe(405);
    expect((await post("/demo/card", {})).status).toBe(405);
    expect((await post("/", {})).status).toBe(405);
    expect((await post("/nobody-here/x/y", {})).status).toBe(405);
  });

  it("capitalized POST paths are not redirected (a redirect would drop the form)", async () => {
    expect((await post("/Demo/signin", { email: OWNER })).status).toBe(404);
  });
});

describe("email input", () => {
  it.each(["sam@example.org ", "\tSam@Example.org", " sam@example.org\n"])(
    "trims %j",
    async (email) => {
      const res = await post("/demo/signin", { email });
      expect(res.status).toBe(200);
      expect(sent).toHaveLength(1);
      expect(sent[0]?.to).toBe(OWNER);
    },
  );

  it("a missing email field is invalid", async () => {
    expect((await post("/demo/signin", {})).status).toBe(400);
  });
});

describe("when email sending fails", () => {
  it("still shows the same message and logs nothing personal", async () => {
    env = {
      DB: db,
      EMAIL: { send: () => Promise.reject(new Error(`boom for ${OWNER}`)) },
    };
    const logged: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logged.push(args.map(String).join(" "));
    });
    const res = await post("/demo/signin", { email: OWNER });
    spy.mockRestore();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("If that email belongs to this page");
    expect(logged).toEqual(["sign-in email failed to send"]);
    expect(logged.join(" ")).not.toContain("example.org");
    expect(logged.join(" ")).not.toContain("token");
  });
});

describe("cross-site protection (Fetch Metadata, Origin fallback)", () => {
  it.each([
    [{ "Sec-Fetch-Site": "same-origin", Origin: "http://localhost:8799" }, 200], // wrangler dev: host rewritten
    [{ "Sec-Fetch-Site": "cross-site", Origin: ORIGIN }, 403],
    [{ "Sec-Fetch-Site": "same-site", Origin: ORIGIN }, 403],
    [{ "Sec-Fetch-Site": "none", Origin: ORIGIN }, 403],
    [{ Origin: ORIGIN }, 200], // older browser without Sec-Fetch-Site
    [{ Origin: "https://evil.example" }, 403],
    [{ Origin: "" }, 403],
  ])("%o → %i", async (headers, status) => {
    const res = await handle(
      new Request(`${ORIGIN}/demo/signin`, {
        method: "POST",
        body: new URLSearchParams({ email: OWNER }),
        headers: { "CF-Connecting-IP": "192.0.2.1", ...headers },
      }),
      env,
    );
    expect(res.status).toBe(status);
  });

  it("no Origin and no Sec-Fetch-Site is refused", async () => {
    const res = await handle(
      new Request(`${ORIGIN}/demo/signin`, {
        method: "POST",
        body: new URLSearchParams({ email: OWNER }),
      }),
      env,
    );
    expect(res.status).toBe(403);
  });
});
