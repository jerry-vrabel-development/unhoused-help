import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isNeedId, shareMailto, shareMessage, smsHref } from "../src/core/share.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

describe("share messages", () => {
  it("say who, what, and where to see it, and nothing else", () => {
    expect(
      shareMessage("Sam & Pepper", "Food", "https://unhoused-help.app/demo/share?need=demo-n4"),
    ).toBe(
      "Can you help Sam & Pepper? Needed right now: Food. https://unhoused-help.app/demo/share?need=demo-n4",
    );
  });

  it("open the phone's own apps with the message filled in, and no recipient", () => {
    const text = "Can you help Sam & Pepper? Needed: Food #1. https://x/y?need=a&b=c";
    expect(smsHref(text)).toBe(`sms:?&body=${encodeURIComponent(text)}`);
    expect(decodeURIComponent(smsHref(text).slice("sms:?&body=".length))).toBe(text);
    const mail = shareMailto("Sam & Pepper", "Food", text);
    expect(mail.startsWith("mailto:?subject=")).toBe(true);
    expect(mail).toContain(`&body=${encodeURIComponent(text)}`);
    expect(mail).not.toContain("@");
  });

  it("only accept need ids that look like ids", () => {
    for (const ok of ["demo-n4", "n-AbC_123"]) expect(isNeedId(ok)).toBe(true);
    for (const bad of ["", "a b", "x".repeat(41), "<x>", null, 4])
      expect(isNeedId(bad)).toBe(false);
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  dispose = made.dispose;
  env = { DB: db };
  await db.batch([
    db.prepare("UPDATE needs SET done_on = '2026-12-01' WHERE id = 'demo-n6'"),
    db.prepare(
      "INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at) VALUES ('other-profile', 'other', 'Other', 'Hi', 'Uptown, Chicago', 'other@example.org', 'o@example.org', '2026-12-01', '2026-12-01')",
    ),
    db.prepare(
      "INSERT INTO needs (id, profile_id, kind, label, note, position, active, updated_on) VALUES ('n-other', 'other-profile', 'food', 'Other food', NULL, 1, 1, '2026-12-01'), ('n-xss', 'other-profile', 'other', '<script>alert(1)</script> & \"quotes\"', 'Note <b>bold</b>', 2, 1, '2026-12-01')",
    ),
  ]);
});
afterAll(async () => {
  await dispose();
});
const get = (path: string) => handle(new Request(`${ORIGIN}${path}`), env);

describe("the Share link on the public page", () => {
  it("is on every open need, named for screen readers, and each need can be linked to", async () => {
    const page = await (await get("/demo")).text();
    expect(page).toContain(
      '<a class="share" href="/demo/share?need=demo-n4">Share with a friend<span class="visually-hidden">: Food</span></a>',
    );
    expect(page).toContain('<li id="need-demo-n1">');
    // Met and hidden needs have no share link.
    expect(page).not.toContain("share?need=demo-n6");
    expect(page).not.toContain("share?need=demo-n7");
  });
});

describe("the share page", () => {
  it("shows the one need, with ways to pass it on", async () => {
    const res = await get("/demo/share?need=demo-n1");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const page = await res.text();
    const url = "https://unhoused-help.app/demo/share?need=demo-n1";
    expect(page).toContain("<h1>Sam &amp; Pepper needs: Housing that takes dogs</h1>");
    expect(page).toContain("<p>Pepper is calm and house-trained.</p>");
    // Link previews in messages.
    expect(page).toContain(
      '<meta property="og:title" content="Help Sam &amp; Pepper: Housing that takes dogs">',
    );
    expect(page).toContain(
      '<meta property="og:description" content="Pepper is calm and house-trained.">',
    );
    expect(page).toContain(`<meta property="og:url" content="${url.replaceAll("&", "&amp;")}">`);
    expect(page).toContain('<meta name="robots" content="noindex">');
    // Text, email, copy, QR, and the way back.
    const message = `Can you help Sam & Pepper? Needed right now: Housing that takes dogs. ${url}`;
    expect(page).toContain(`href="sms:?&amp;body=${encodeURIComponent(message)}"`);
    expect(page).toContain("Email it to a friend");
    expect(page).toContain(`<input id="share-link" type="url" value="${url}" readonly>`);
    expect(page).toContain('<label for="share-link">');
    expect(page).toContain("<title>QR code for this need: Housing that takes dogs</title>");
    expect(page).toContain('href="https://unhoused-help.app/demo#need-demo-n1"');
    expect(page).toContain(
      "mailto:sam@example.org?subject=I%20can%20help%3A%20Housing%20that%20takes%20dogs",
    );
  });

  it("a met need says thank you and points to what's needed now, with nothing to share", async () => {
    const page = await (await get("/demo/share?need=demo-n6")).text();
    expect(page).toContain("<h1>Met, thank you: Power and wifi</h1>");
    expect(page).toContain("See what helps Sam &amp; Pepper right now");
    expect(page).not.toContain("Text it to a friend");
  });

  it("a need with no note still previews well, and says when someone's on it", async () => {
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Shr0000000000000', 'demo-profile', 'shr@example.org', 'Shr', 'active', 1)",
      )
      .run();
    await db
      .prepare(
        "INSERT INTO claims (need_id, profile_id, member_id, created_at) VALUES ('demo-n4', 'demo-profile', 'm-Shr0000000000000', 1)",
      )
      .run();
    const page = await (await get("/demo/share?need=demo-n4")).text();
    expect(page).toContain(
      '<meta property="og:description" content="See how you can help Sam &amp; Pepper.">',
    );
    expect(page).toContain("Someone on the support team is on it.");
    expect(page).not.toContain("Shr"); // never who
  });

  it("hidden needs, other pages' needs and junk ids are not found", async () => {
    for (const path of [
      "/demo/share?need=demo-n7",
      "/demo/share?need=n-other",
      "/demo/share?need=nope",
      "/demo/share?need=%3Cx%3E",
      "/demo/share",
      "/nobody/share?need=demo-n1",
    ]) {
      expect((await get(path)).status, path).toBe(404);
    }
  });

  it("escapes what the owner wrote, everywhere it appears", async () => {
    const page = await (await get("/other/share?need=n-xss")).text();
    expect(page).not.toContain("<script>alert(1)</script>");
    expect(page).not.toContain("<b>bold</b>");
    expect(page).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;");
  });
});
