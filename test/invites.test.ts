import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sha256Hex } from "../src/core/auth.js";
import { type StartInput, checkStart } from "../src/core/start.js";
import { cleanup } from "../src/worker/cleanup.js";
import { type Env, handle } from "../src/worker/index.js";
import { STARTS_PER_IP_PER_HOUR, createInvite } from "../src/worker/start.js";
import { makeDb } from "./helpers/db.js";

const good: StartInput = {
  slug: "Rae-and-Moss",
  displayName: "  Rae  &  Moss ",
  area: "Uptown, Chicago",
  intro: "I'm Rae. Moss is my cat. Here's what helps.",
  ownerEmail: " Rae@Example.org ",
  contactEmail: "help-rae@example.org",
};

describe("the setup form's rules", () => {
  it("cleans up what was typed", () => {
    expect(checkStart(good)).toEqual({
      ok: true,
      value: {
        slug: "rae-and-moss",
        displayName: "Rae & Moss",
        area: "Uptown, Chicago",
        intro: "I'm Rae. Moss is my cat. Here's what helps.",
        ownerEmail: "rae@example.org",
        contactEmail: "help-rae@example.org",
      },
    });
  });

  it("refuses bad or reserved addresses, missing fields, and anything that says where to find someone", () => {
    const fieldsFor = (over: Partial<StartInput>) => {
      const r = checkStart({ ...good, ...over });
      return r.ok ? [] : r.errors.map((e) => e.field);
    };
    for (const slug of ["", "a", "-rae", "rae--moss", "start", "privacy", "invite", "has space"]) {
      expect(fieldsFor({ slug }), slug).toEqual(["slug"]);
    }
    expect(fieldsFor({ displayName: " " })).toEqual(["displayName"]);
    expect(fieldsFor({ area: "1234 N Clark St" })).toEqual(["area"]);
    expect(fieldsFor({ intro: "Call me at 773-555-0101" })).toEqual(["intro"]);
    expect(fieldsFor({ intro: "I sleep by the lake every night" })).toEqual(["intro"]);
    expect(fieldsFor({ ownerEmail: "nope", contactEmail: "" })).toEqual([
      "ownerEmail",
      "contactEmail",
    ]);
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; text: string }[] = [];
let ip = "192.0.2.33";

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
  sent = [];
  ip = `192.0.2.${String(Math.floor(Math.random() * 200) + 1)}`;
  await db.batch([
    db.prepare("DELETE FROM invites"),
    db.prepare("DELETE FROM rate_limits"),
    db.prepare("DELETE FROM profiles WHERE id != 'demo-profile'"),
  ]);
});

function req(
  path: string,
  form?: Record<string, string>,
  opts: { site?: string; cookie?: string } = {},
) {
  const h = new Headers({ "Sec-Fetch-Site": opts.site ?? "same-origin", "CF-Connecting-IP": ip });
  if (opts.cookie) h.set("Cookie", opts.cookie);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
const start = (invite: string, over: Partial<StartInput> = {}) =>
  req("/start", { invite, ...good, ...over });
const invitesLeft = async () =>
  (await db.prepare("SELECT COUNT(*) AS n FROM invites").first<{ n: number }>())?.n ?? -1;

describe("setting up a page from an invite", () => {
  it("a missing, junk or unknown invite shows a plain explanation", async () => {
    for (const path of ["/start", "/start?invite=junk", `/start?invite=${"A".repeat(43)}`]) {
      const res = await req(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain("This invite link doesn't work");
    }
  });

  it("opening the link shows the form and doesn't use the invite up", async () => {
    const invite = await createInvite(db, Date.now());
    const page = await (await req(`/start?invite=${invite}`)).text();
    expect(page).toContain("<h1>Set up your page</h1>");
    expect(page).toContain(`<input type="hidden" name="invite" value="${invite}">`);
    expect(page).toContain('<label for="start-slug">');
    expect(page).toContain('aria-describedby="start-ownerEmail-hint"');
    expect(page).toContain('href="/privacy"');
    expect(await invitesLeft()).toBe(1);
  });

  it("creates the page, spends the invite, and emails a sign-in link that works", async () => {
    const invite = await createInvite(db, Date.now());
    const res = await start(invite);
    expect(res.status).toBe(201);
    const done = await res.text();
    expect(done).toContain("Your page is ready");
    expect(done).toContain("unhoused-help.app/rae-and-moss");
    expect(await invitesLeft()).toBe(0);
    // Only a hash was ever stored.
    expect(
      await db
        .prepare("SELECT 1 FROM invites WHERE token_hash = ?")
        .bind(await sha256Hex(invite))
        .first(),
    ).toBeNull();

    const row = await db
      .prepare(
        "SELECT display_name, area, contact_email, owner_email, status FROM profiles WHERE slug = 'rae-and-moss'",
      )
      .first();
    expect(row).toEqual({
      display_name: "Rae & Moss",
      area: "Uptown, Chicago",
      contact_email: "help-rae@example.org",
      owner_email: "rae@example.org",
      status: "active",
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("rae@example.org");
    const token =
      /rae-and-moss\/signin\?token=([A-Za-z0-9_-]{43})/.exec(sent[0]?.text ?? "")?.[1] ?? "";
    const signedIn = await req("/rae-and-moss/signin", { token });
    expect(signedIn.headers.get("Location")).toBe("/rae-and-moss/home");
    const cookie = (signedIn.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
    expect((await req("/rae-and-moss/home", undefined, { cookie })).status).toBe(200);
    // Their sign-in is for their page only.
    expect((await req("/demo/home", undefined, { cookie })).headers.get("Location")).toBe(
      "/demo/signin",
    );

    const pub = await (await req("/rae-and-moss")).text();
    expect(pub).toContain("<h1>Rae &amp; Moss</h1>");
    expect(pub).toContain("help-rae@example.org");
    expect(pub).not.toMatch(/[^-]rae@example\.org/);
  });

  it("an invite works once", async () => {
    const invite = await createInvite(db, Date.now());
    expect((await start(invite)).status).toBe(201);
    const again = await start(invite, { slug: "rae-two" });
    expect(again.status).toBe(404);
    expect((await req("/rae-two")).status).toBe(404);
  });

  it("two tries at the same moment still make only one page", async () => {
    const invite = await createInvite(db, Date.now());
    const [a, b] = await Promise.all([
      start(invite, { slug: "rae-a" }),
      start(invite, { slug: "rae-b" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 404]);
    const n = await db
      .prepare("SELECT COUNT(*) AS n FROM profiles WHERE slug IN ('rae-a', 'rae-b')")
      .first<{ n: number }>();
    expect(n?.n).toBe(1);
  });

  it("a taken address is refused and the invite is kept for another try", async () => {
    const invite = await createInvite(db, Date.now());
    const res = await start(invite, { slug: "demo" });
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("That address is taken. Try another.");
    expect(page).toContain('aria-invalid="true"');
    expect(page).toContain('value="Uptown, Chicago"'); // what was typed is kept
    expect(await invitesLeft()).toBe(1);
    expect((await start(invite)).status).toBe(201);
  });

  it("form mistakes keep the invite and what was typed", async () => {
    const invite = await createInvite(db, Date.now());
    const res = await start(invite, { area: "1234 N Clark St", intro: "" });
    expect(res.status).toBe(400);
    const page = await res.text();
    expect(page).toContain("Just the neighborhood, please.");
    expect(page).toContain("Write a sentence or two.");
    expect(page).toContain('aria-describedby="start-area-hint start-area-msg"');
    expect(await invitesLeft()).toBe(1);
    expect(sent).toHaveLength(0);
  });

  it("an expired invite doesn't work, and the daily cleanup removes it", async () => {
    const now = Date.now();
    const invite = await createInvite(db, now - 15 * 24 * 60 * 60 * 1000);
    expect((await req(`/start?invite=${invite}`)).status).toBe(404);
    expect((await start(invite)).status).toBe(404);
    expect((await cleanup(db, now)).invites).toBe(1);
    expect(await invitesLeft()).toBe(0);
  });

  it("refuses posts from other sites, and too many tries from one connection", async () => {
    const invite = await createInvite(db, Date.now());
    expect((await req("/start", { invite, ...good }, { site: "cross-site" })).status).toBe(403);
    for (let i = 0; i < STARTS_PER_IP_PER_HOUR; i++) await start(invite, { slug: "x" });
    const limited = await start(invite);
    expect(limited.status).toBe(429);
    expect(await limited.text()).toContain("Too many tries");
    expect(await invitesLeft()).toBe(1);
  });
});
