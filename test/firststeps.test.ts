import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { firstSteps, showFirstSteps } from "../src/core/firststeps.js";
import { type Env, handle } from "../src/worker/index.js";
import { createInvite } from "../src/worker/start.js";
import { makeDb } from "./helpers/db.js";

describe("the getting-started steps", () => {
  const none = { openNeeds: 0, hasPicture: false, members: 0, givingLinks: 0 };

  it("start all to do, in order, with one optional", () => {
    const steps = firstSteps(none);
    expect(steps.map((s) => [s.key, s.done, s.optional])).toEqual([
      ["needs", false, false],
      ["picture", false, false],
      ["supporter", false, false],
      ["give", false, true],
    ]);
    expect(showFirstSteps(steps)).toBe(true);
  });

  it("go away when the required ones are done, with or without a way to give", () => {
    const required = { openNeeds: 2, hasPicture: true, members: 1, givingLinks: 0 };
    expect(showFirstSteps(firstSteps(required))).toBe(false);
    expect(showFirstSteps(firstSteps({ ...required, members: 0, givingLinks: 3 }))).toBe(true);
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; text: string }[] = [];
let cookie = "";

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
  await db.batch([
    db.prepare("DELETE FROM members"),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM rate_limits"),
    db.prepare("UPDATE profiles SET avatar = NULL WHERE id = 'demo-profile'"),
  ]);
});

function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.61" });
  if (cookie) h.set("Cookie", cookie);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
async function signIn(slug: string, email: string): Promise<void> {
  cookie = "";
  sent = [];
  await req(`/${slug}/signin`, { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  cookie =
    ((await req(`/${slug}/signin`, { token })).headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const box = (page: string) =>
  page.includes('id="start-h"')
    ? page.slice(
        page.indexOf('id="start-h"'),
        page.indexOf("</section>", page.indexOf('id="start-h"')),
      )
    : "";

describe("Getting started on Home", () => {
  it("a brand-new page from an invite starts with everything to do, said in words", async () => {
    const invite = await createInvite(db, Date.now());
    await req("/start", {
      invite,
      slug: "rae",
      displayName: "Rae",
      area: "Uptown, Chicago",
      intro: "Hi, I'm Rae.",
      ownerEmail: "rae@example.org",
      contactEmail: "rae@example.org",
    });
    await signIn("rae", "rae@example.org");
    const page = await (await req("/rae/home")).text();
    const steps = box(page);
    expect(steps).toContain("0 of 3 done.");
    expect(steps).toContain(
      '<strong>To do:</strong> <a href="/rae/edit">Add what would help right now</a>',
    );
    expect(steps).toContain('<a href="/rae/about#avatar">Pick an avatar or add a photo</a>');
    expect(steps).toContain('<a href="/rae/card">Get your first supporter</a>');
    expect(steps).toContain(
      '<strong>Optional:</strong> <a href="/rae/about#links">Add a way to give money</a>',
    );
    expect(steps).toContain("usually ask for ID");
    // The usual "no open needs" reminder isn't repeated while the checklist shows.
    expect(page).not.toContain("Your page has no open needs");
  });

  it("marks what's done in words, counts it, and goes away when the required steps are done", async () => {
    await signIn("demo", "sam@example.org");
    // The demo page has needs and a Venmo link, but no picture and no team yet.
    let steps = box(await (await req("/demo/home")).text());
    expect(steps).toContain("1 of 3 done.");
    expect(steps).toContain("<strong>Done:</strong> Add what would help right now");
    expect(steps).toContain("<strong>Done:</strong> Add a way to give money");
    expect(steps).toContain("<strong>To do:</strong>");

    await req("/demo/about", { op: "avatar", shape: "circle", color: "teal", symbol: "dog" });
    steps = box(await (await req("/demo/home")).text());
    expect(steps).toContain("2 of 3 done.");

    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Fst0000000000000', 'demo-profile', 'f@example.org', 'F', 'active', 1)",
      )
      .run();
    const page = await (await req("/demo/home")).text();
    expect(box(page)).toBe("");
    expect(page).not.toContain("Getting started");
  });
});
