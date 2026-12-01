import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  CARD_SETS,
  LEGENDARY,
  RARE_CHANCE,
  cardByKey,
  drawCard,
  thanksEmail,
} from "../src/core/cards.js";
import { NEED_KINDS } from "../src/core/needs.js";
import { type Env, handle } from "../src/worker/index.js";
import { THANKS_LIMITS } from "../src/worker/thanks.js";
import { makeDb } from "./helpers/db.js";

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { to: string; subject: string; text: string }[] = [];
let cookie = "";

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

function req(path: string, form?: Record<string, string>, headers: Record<string, string> = {}) {
  const h = new Headers({
    "Sec-Fetch-Site": "same-origin",
    "CF-Connecting-IP": "203.0.113.50",
    ...headers,
  });
  if (cookie) h.set("Cookie", cookie);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}

beforeEach(async () => {
  sent = [];
  cookie = "";
  await db.prepare("DELETE FROM thanks").run();
  await db.prepare("DELETE FROM rate_limits").run();
  await db.prepare("UPDATE needs SET done_on = NULL, updated_on = '2026-11-01'").run();
  await req("/demo/signin", { email: "sam@example.org" });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  cookie =
    ((await req("/demo/signin", { token })).headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
  sent = [];
});

describe("cards", () => {
  it("every need kind has two common cards and one rare one", () => {
    for (const kind of NEED_KINDS) {
      const set = CARD_SETS[kind];
      expect(set.filter((c) => c.rarity === "common")).toHaveLength(2);
      expect(set.filter((c) => c.rarity === "rare")).toHaveLength(1);
    }
  });

  it("draws rare below the rare chance and common above, across the whole range", () => {
    expect(drawCard("food", false, 0).rarity).toBe("rare");
    expect(drawCard("food", false, RARE_CHANCE - 0.0001).rarity).toBe("rare");
    expect(drawCard("food", false, RARE_CHANCE).rarity).toBe("common");
    expect(drawCard("food", false, 0.9999).rarity).toBe("common");
    const commons = new Set([0.3, 0.5, 0.7, 0.95].map((r) => drawCard("food", false, r).key));
    expect(commons.size).toBe(2);
  });

  it("a personal note always makes it legendary", () => {
    expect(drawCard("work", true, 0.5)).toBe(LEGENDARY);
  });

  it("cards are found by key, and keys are unique", () => {
    const keys = [
      ...Object.values(CARD_SETS)
        .flat()
        .map((c) => c.key),
      LEGENDARY.key,
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(cardByKey("shower-hero")?.title).toBe("Shower Hero");
    expect(cardByKey("from-the-heart")).toBe(LEGENDARY);
    expect(cardByKey("nope")).toBeNull();
  });

  it("the email says who it's from, for what, and links to the card", () => {
    const m = thanksEmail({
      to: "m@x.org",
      helperName: "Maria",
      fromName: "Jerry & Bash",
      needLabel: "Showers",
      link: "https://x/t/abc",
    });
    expect(m.subject).toBe("Jerry & Bash sent you something");
    expect(m.text).toContain('Jerry & Bash sent you a thank-you card for helping with "Showers".');
    expect(m.text).toContain("Open it: https://x/t/abc");
  });
});

describe("Done, thank you!", () => {
  it("a met need moves to 'Recently met' and loses its help buttons", async () => {
    await db.prepare("UPDATE needs SET done_on = '2026-11-30' WHERE id = 'demo-n5'").run();
    const body = await (await req("/demo")).text();
    expect(body).toContain('<h2 id="met-h">Recently met. Thank you!</h2>');
    expect(body).toContain(
      '<span class="need-label">Showers</span>: Done, thank you! <span class="meta"><time datetime="2026-11-30">Nov 30, 2026</time>',
    );
    expect(body).not.toContain("I%20can%20help%3A%20Showers");
    expect(body.indexOf('id="met-h"')).toBeGreaterThan(body.indexOf('<ol class="needs">'));
  });

  it("the editor checkbox marks a need done, keeps the first date, and can reopen it", async () => {
    const edit = await (await req("/demo/edit")).text();
    expect(edit).toContain('Met: show "Done, thank you!"');
    // Build the form from the editor's own fields.
    const fields: Record<string, string> = {};
    const pairs: [string, string][] = [];
    // Need ids only: links left out of the form keep their stored values.
    for (const m of edit.matchAll(/<input type="hidden" name="ids" value="([^"]+)">/g))
      pairs.push(["ids", m[1] ?? ""]);
    const rows = (
      await db
        .prepare("SELECT * FROM needs WHERE profile_id = 'demo-profile' ORDER BY position")
        .all<Record<string, string | number | null>>()
    ).results;
    for (const r of rows) {
      const p = `need:${String(r.id)}:`;
      fields[`${p}label`] = String(r.label);
      fields[`${p}kind`] = String(r.kind);
      fields[`${p}note`] = String(r.note ?? "");
      if (r.active === 1) fields[`${p}active`] = "1";
      fields[`${p}action-label`] = String(r.action_label ?? "");
      fields[`${p}action-url`] = String(r.action_url ?? "");
    }
    const p = await db
      .prepare("SELECT intro, cant_use FROM profiles WHERE id = 'demo-profile'")
      .first<{ intro: string; cant_use: string | null }>();
    fields.intro = p?.intro ?? "";
    fields["cant-use"] = p?.cant_use ?? "";
    const post = (extra: Record<string, string>) => {
      const body = new URLSearchParams();
      for (const [k, v] of pairs) body.append(k, v);
      for (const [k, v] of Object.entries({ ...fields, ...extra })) body.append(k, v);
      return handle(
        new Request(`${ORIGIN}/demo/edit`, {
          method: "POST",
          body,
          headers: { "Sec-Fetch-Site": "same-origin", Cookie: cookie },
        }),
        env,
      );
    };
    expect((await post({ "need:demo-n5:done": "1" })).status).toBe(303);
    const first = await db
      .prepare("SELECT done_on FROM needs WHERE id = 'demo-n5'")
      .first<{ done_on: string | null }>();
    expect(first?.done_on).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await db.prepare("UPDATE needs SET done_on = '2026-11-02' WHERE id = 'demo-n5'").run();
    await post({ "need:demo-n5:done": "1", "need:demo-n5:note": "edited" });
    expect(await db.prepare("SELECT done_on FROM needs WHERE id = 'demo-n5'").first()).toEqual({
      done_on: "2026-11-02",
    });
    await post({});
    expect(await db.prepare("SELECT done_on FROM needs WHERE id = 'demo-n5'").first()).toEqual({
      done_on: null,
    });
  });
});

describe("sending a thank-you card", () => {
  const send = (over: Record<string, string> = {}) =>
    req("/demo/thanks", {
      name: "Maria",
      email: "Maria@Example.org",
      need: "demo-n4",
      note: "",
      done: "1",
      ...over,
    });

  it("the editor has a Say thank you box with the needs to choose from", async () => {
    const body = await (await req("/demo/edit")).text();
    expect(body).toContain('<h2 id="thanks-h">Say thank you</h2>');
    expect(body).toContain('<option value="demo-n4">Food</option>');
    expect(body).toContain("never stored");
  });

  it("stores the card without the email, emails the link, and marks the need done", async () => {
    const res = await send();
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo/edit?thanked=1#thanks");
    const row = await db.prepare("SELECT * FROM thanks").first();
    expect(row).toMatchObject({
      helper_name: "Maria",
      need_kind: "food",
      need_label: "Food",
      note: null,
      profile_id: "demo-profile",
    });
    expect(JSON.stringify(row)).not.toContain("example.org");
    expect(String(row?.id)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(["common", "rare"]).toContain(row?.rarity);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.to).toBe("maria@example.org");
    expect(sent[0]?.subject).toBe("Sam & Pepper sent you something");
    expect(sent[0]?.text).toContain(`https://unhoused-help.app/t/${String(row?.id)}`);
    expect(
      await db
        .prepare("SELECT done_on FROM needs WHERE id = 'demo-n4'")
        .first<{ done_on: string | null }>(),
    ).not.toEqual({ done_on: null });
    expect(await (await req("/demo/edit?thanked=1")).text()).toContain("Thank-you card sent.");
  });

  it("a personal note makes it legendary; unchecking 'done' leaves the need open", async () => {
    await send({ note: "Thank you so much, Maria.", done: "" });
    expect(await db.prepare("SELECT card_key, rarity, note FROM thanks").first()).toEqual({
      card_key: "from-the-heart",
      rarity: "legendary",
      note: "Thank you so much, Maria.",
    });
    expect(await db.prepare("SELECT done_on FROM needs WHERE id = 'demo-n4'").first()).toEqual({
      done_on: null,
    });
  });

  it("validates, keeps what was typed, and sends nothing", async () => {
    const res = await send({ name: "", email: "nope", need: "x", note: "call me 773-555-1234" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(body).toContain("Not sent yet");
    for (const f of ["name", "email", "need", "note"])
      expect(body).toContain(`id="thanks-${f}-msg"`);
    expect(body).toContain("call me 773-555-1234</textarea>");
    expect(sent).toHaveLength(0);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM thanks").first()).toEqual({ n: 0 });
  });

  it("won't use another profile's need", async () => {
    await db
      .prepare(
        "INSERT OR IGNORE INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other', 'other', 'O', 'I', 'A', 'o@example.org', 'o@example.org', 't', '2026-12-01')",
      )
      .run();
    await db
      .prepare(
        "INSERT OR IGNORE INTO needs (id, profile_id, kind, label, position, updated_on) VALUES ('x1', 'other', 'food', 'Theirs', 1, '2026-11-01')",
      )
      .run();
    expect((await send({ need: "x1" })).status).toBe(400);
  });

  it("is owner-only, same-site, and rate-limited", async () => {
    const saved = cookie;
    cookie = "";
    expect((await send()).headers.get("Location")).toBe("/demo/signin");
    cookie = saved;
    expect(
      (await req("/demo/thanks", { name: "M" }, { "Sec-Fetch-Site": "cross-site" })).status,
    ).toBe(403);
    expect((await req("/demo/thanks")).status).toBe(405);
    for (let i = 0; i < THANKS_LIMITS.perProfilePerDay; i++) await send({ done: "" });
    expect((await send()).status).toBe(429);
  });

  it("deletes a sent card", async () => {
    await send();
    const id = String((await db.prepare("SELECT id FROM thanks").first<{ id: string }>())?.id);
    await req("/demo/thanks", { op: `delete:${id}` });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM thanks").first()).toEqual({ n: 0 });
    expect((await req(`/t/${id}`)).status).toBe(404);
  });
});

describe("the card page", () => {
  async function cardId(note = ""): Promise<string> {
    await req("/demo/thanks", {
      name: "Maria",
      email: "m@example.org",
      need: "demo-n5",
      note,
      done: "",
    });
    return String(
      (await db.prepare("SELECT id FROM thanks ORDER BY created_at DESC").first<{ id: string }>())
        ?.id,
    );
  }

  it("shows a sealed card that opens without JavaScript, rarity in words", async () => {
    const id = await cardId();
    const res = await req(`/t/${id}`);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain("<h1>Maria, Sam &amp; Pepper sent you something</h1>");
    expect(body).toContain("For helping with: Showers");
    expect(body).toMatch(/<details>\s*<summary>.*Tap to open your card<\/summary>/s);
    expect(body).toMatch(/<p class="rarity">(Card|Rare card)<\/p>/);
    expect(body).toContain('<meta name="robots" content="noindex">');
    expect(body).not.toMatch(/<script/i);
    expect(body).toContain("prefers-reduced-motion: reduce");
    expect(body).toContain(
      `sms:?&amp;body=Sam%20%26%20Pepper%20sent%20me%20a%20thank-you%20card%3A%20https%3A%2F%2Funhoused-help.app%2Ft%2F${id}`,
    );
    expect(body).toContain('href="https://unhoused-help.app/demo"');
  });

  it("a legendary card shows the note, escaped", async () => {
    const body = await (await req(`/t/${await cardId("You're <b>amazing</b>.")}`)).text();
    expect(body).toContain('<p class="rarity">Legendary card</p>');
    expect(body).toContain('<p class="note">You&#39;re &lt;b&gt;amazing&lt;/b&gt;.</p>');
  });

  it("unknown or malformed ids are not found; writes are refused", async () => {
    expect((await req(`/t/${"a".repeat(43)}`)).status).toBe(404);
    expect((await req("/t/short")).status).toBe(404);
    expect((await req(`/t/${"a".repeat(43)}`, {})).status).toBe(405);
  });
});
