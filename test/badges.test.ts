import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { badgesFor, nextMilestone } from "../src/core/badges.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe("working out badges", () => {
  it("a new helper has none", () => {
    expect(badgesFor({ cardKinds: [], approvedAt: NOW, given: [] }, NOW)).toEqual([]);
  });

  it("milestones, kinds of help, time and given badges, in a steady order", () => {
    const b = badgesFor(
      {
        cardKinds: ["food", "work", "food", "mail", "food"],
        approvedAt: NOW - 200 * DAY,
        given: ["pet-friend", "above-and-beyond"],
      },
      NOW,
    );
    expect(b.map((x) => x.name)).toEqual([
      "First help",
      "Five helps",
      "Work ally",
      "Mail and ID hero",
      "Kept someone fed",
      "One month on the team",
      "Six months on the team",
      "Above and beyond",
      "Friend to the pets",
    ]);
    // Every badge has words: a name and what it was for.
    for (const x of b) {
      expect(x.name.length).toBeGreaterThan(2);
      expect(x.why.length).toBeGreaterThan(5);
    }
  });

  it("ignores unknown kinds and unknown given keys, and a missing join date", () => {
    const b = badgesFor({ cardKinds: ["nonsense"], approvedAt: null, given: ["made-up"] }, NOW);
    expect(b.map((x) => x.key)).toEqual(["first-help"]);
  });

  it("says how far to the next milestone", () => {
    expect(nextMilestone(0)).toEqual({ name: "First help", toGo: 1 });
    expect(nextMilestone(2)).toEqual({ name: "Five helps", toGo: 3 });
    expect(nextMilestone(25)).toBeNull();
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";
const MARIA = "m-Mar0000000000000";
const LEE = "m-Lee0000000000000";
const PAT = "m-Pat0000000000000";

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
  const now = Date.now();
  await db.batch([
    db.prepare("DELETE FROM member_badges"),
    db.prepare("DELETE FROM thanks"),
    db.prepare("DELETE FROM members"),
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM rate_limits"),
    db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at, decided_at) VALUES (?, 'demo-profile', 'maria@example.org', 'Maria', 'active', ?, ?), (?, 'demo-profile', 'lee@example.org', 'Lee', 'active', ?, ?), (?, 'demo-profile', 'pat@example.org', 'Pat', 'pending', ?, NULL)",
      )
      .bind(MARIA, now - 41 * DAY, now - 40 * DAY, LEE, now, now, PAT, now),
    db
      .prepare(
        "INSERT INTO thanks (id, profile_id, need_kind, need_label, helper_name, card_key, rarity, created_at, member_id) VALUES ('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA1', 'demo-profile', 'food', 'Food', 'Maria', 'full-bowl', 'common', 1, ?), ('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA2', 'demo-profile', 'food', 'Food', 'Maria', 'full-bowl', 'common', 2, ?)",
      )
      .bind(MARIA, MARIA),
  ]);
});

function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.77" });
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
const team = async () => (await req("/demo/team")).text();
const given = async () =>
  (await db.prepare("SELECT member_id, badge_key FROM member_badges ORDER BY member_id").all())
    .results;

describe("who sees badges", () => {
  it("a helper sees their own, with progress, and is told nobody else on the team does", async () => {
    await signIn("maria@example.org");
    const page = await team();
    expect(page).toContain('<h2 id="my-badges-h">Your badges</h2>');
    expect(page).toContain("Just between you and Sam. Nobody else on the team sees them.");
    for (const name of ["First help", "Kept someone fed", "One month on the team"]) {
      expect(page).toContain(`<strong>${name}</strong>`);
    }
    expect(page).toContain("3 more needs met for <strong>Five helps</strong>.");
    expect(page).not.toContain("Your helpers&#39; badges");
  });

  it("another helper never sees someone else's badges", async () => {
    await signIn("lee@example.org");
    const page = await team();
    expect(page).toContain("None yet.");
    expect(page).not.toContain("Kept someone fed");
    expect(page).not.toContain("One month on the team");
  });

  it("the public page shows no badges at all", async () => {
    const page = await (await req("/demo")).text();
    for (const word of ["First help", "Kept someone fed", "badge"])
      expect(page).not.toContain(word);
  });

  it("the owner sees each helper's badges, but not pending people's", async () => {
    await signIn("sam@example.org");
    const page = await team();
    const box = page.slice(page.indexOf('id="team-badges-h"'), page.indexOf('id="who-h"'));
    expect(box).toContain("<h3>Maria</h3>");
    expect(box).toContain("Kept someone fed");
    expect(box).toContain("<h3>Lee</h3>");
    expect(box).not.toContain("Pat");
    expect(box).toContain('<label for="give-m-Mar0000000000000">Give Maria a badge</label>');
  });
});

describe("giving badges", () => {
  it("the owner gives one, the helper sees it, and the owner can take it back", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/team", { op: `give-badge:${MARIA}`, badge: "above-and-beyond" });
    expect(res.headers.get("Location")).toBe("/demo/team?badge=given#badges");
    expect(await (await req("/demo/team?badge=given")).text()).toContain("Badge given.");
    expect(await given()).toEqual([{ member_id: MARIA, badge_key: "above-and-beyond" }]);
    // Giving it twice changes nothing.
    await req("/demo/team", { op: `give-badge:${MARIA}`, badge: "above-and-beyond" });
    expect(await given()).toHaveLength(1);

    await signIn("maria@example.org");
    expect(await team()).toContain("<strong>Above and beyond</strong>");
    await signIn("lee@example.org");
    expect(await team()).not.toContain("Above and beyond");

    await signIn("sam@example.org");
    const back = await req("/demo/team", { op: `take-badge:${MARIA}:above-and-beyond` });
    expect(back.headers.get("Location")).toBe("/demo/team?badge=taken#badges");
    expect(await given()).toEqual([]);
  });

  it("only from the list, only to active members of this page, and only by the owner", async () => {
    await signIn("sam@example.org");
    for (const [op, badge] of [
      [`give-badge:${MARIA}`, "made-up"],
      [`give-badge:${MARIA}`, "constructor"],
      [`give-badge:${PAT}`, "always-there"],
      ["give-badge:m-Nobody0000000000", "always-there"],
    ] as const) {
      const res = await req("/demo/team", { op, badge });
      expect(res.headers.get("Location"), `${op} ${badge}`).toBe("/demo/team?badge=none#badges");
    }
    await signIn("lee@example.org");
    await req("/demo/team", { op: `give-badge:${LEE}`, badge: "always-there" });
    expect(await given()).toEqual([]);
  });

  it("taking back a badge that wasn't given, or a garbled request, changes nothing", async () => {
    await signIn("sam@example.org");
    for (const op of [
      `take-badge:${MARIA}:above-and-beyond`,
      `take-badge:${MARIA}:NOT_A_KEY`,
      "take-badge:nope",
    ]) {
      expect((await req("/demo/team", { op })).headers.get("Location"), op).toBe(
        "/demo/team?badge=none#badges",
      );
    }
  });

  it("a helper's given badges go when they leave the team", async () => {
    await signIn("sam@example.org");
    await req("/demo/team", { op: `give-badge:${LEE}`, badge: "always-there" });
    expect(await given()).toHaveLength(1);
    await signIn("lee@example.org");
    await req("/demo/team", { op: "leave", sure: "1" });
    expect(await given()).toEqual([]);
  });
});
