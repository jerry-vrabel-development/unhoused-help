import { afterAll, beforeAll, describe, expect, it } from "vitest";
import worker, { type Env, SECURITY_HEADERS, handle, publicUrl } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

let env: Env;
let dispose: () => Promise<void>;

beforeAll(async () => {
  const made = await makeDb();
  env = { DB: made.db };
  dispose = made.dispose;
});
afterAll(async () => {
  await dispose();
});

const get = (path: string, method = "GET") =>
  handle(new Request(`https://unhoused-help.app${path}`, { method }), env);

describe("worker basics", () => {
  it("GET /health is ok", async () => {
    const res = await get("/health");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("unknown paths get a readable 404 page", async () => {
    for (const path of [
      "/demo/card/extra",
      "//demo",
      "/nobody-here",
      "/demo/extra",
      "/edit",
      "/%E0%A4%A",
    ]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(res.headers.get("Content-Type")).toMatch(/text\/html/);
      expect(await res.text()).toContain("There's no page at this address");
    }
  });

  it("rejects writes", async () => {
    expect((await get("/demo", "POST")).status).toBe(405);
  });

  it("every response carries the security headers", async () => {
    const responses = [
      await get("/health"),
      await get("/x"),
      await get("/demo"),
      await get("/Demo"),
    ];
    for (const res of responses) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(res.headers.get(name)).toBe(value);
      }
    }
  });

  it("the CSP allows no scripts", () => {
    expect(SECURITY_HEADERS["Content-Security-Policy"]).toMatch(/default-src 'none'/);
    expect(SECURITY_HEADERS["Content-Security-Policy"]).not.toMatch(/script-src/);
  });

  it("the default export routes to handle", () => {
    expect(worker.fetch).toBe(handle);
  });
});

describe("profile page", () => {
  it("serves an active profile, briefly cacheable", async () => {
    const res = await get("/demo");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const body = await res.text();
    expect(body).toContain("<h1>Sam &amp; Pepper</h1>");
    expect(body).toContain("Sample Park, Example City");
  });

  it("lists active needs in priority order, as a numbered list, with dates", async () => {
    const body = await (await get("/demo")).text();
    const order = [
      "Housing that takes dogs",
      "Work",
      "A mailing address",
      "Food",
      "Showers",
      "Power and wifi",
    ];
    const positions = order.map((label) =>
      body.indexOf(`<span class="need-label">${label}</span>`),
    );
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(body).toContain('<ol class="needs">');
    expect(body).toContain('Updated <time datetime="2026-11-28">Nov 28, 2026</time>');
    expect(body).not.toContain("A place to work"); // inactive
  });

  it("groups links: payments under Give, resume and portfolio under work", async () => {
    const body = await (await get("/demo")).text();
    const give = body.indexOf('id="give-h"');
    const work = body.indexOf('id="work-h"');
    expect(give).toBeGreaterThan(0);
    expect(work).toBeGreaterThan(give);
    expect(body.indexOf("https://buy.stripe.com/test_demo")).toBeGreaterThan(give);
    expect(body.indexOf("https://buy.stripe.com/test_demo")).toBeLessThan(work);
    expect(body.lastIndexOf("https://example.org/resume.pdf")).toBeGreaterThan(work);
    expect(body).not.toContain('id="more-h"'); // no "other" links in the demo
    expect(body).toContain('rel="noopener noreferrer"');
  });

  it("shows email as the only contact and the newest date as last updated", async () => {
    const body = await (await get("/demo")).text();
    expect(body).toContain('<a href="mailto:sam@example.org">sam@example.org</a>');
    expect(body).toContain('Page last updated <time datetime="2026-11-28">');
    expect(body).not.toMatch(/<script/i);
    expect(body).toContain('<meta name="robots" content="noindex">');
  });

  it("redirects capitalized or trailing-slash URLs to the one real address", async () => {
    for (const path of ["/Demo", "/DEMO", "/demo/"]) {
      const res = await get(path);
      expect(res.status, path).toBe(301);
      expect(res.headers.get("Location")).toBe("/demo");
    }
  });

  it("hidden profiles are not found", async () => {
    await env.DB.prepare("UPDATE profiles SET status = 'hidden' WHERE slug = 'demo'").run();
    expect((await get("/demo")).status).toBe(404);
    await env.DB.prepare("UPDATE profiles SET status = 'active' WHERE slug = 'demo'").run();
    expect((await get("/demo")).status).toBe(200);
  });
});

describe("profile page: hostile and broken data", () => {
  it("escapes everything a person typed", async () => {
    await env.DB.prepare(
      `INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at)
       VALUES ('x', 'xss', '<script>alert(1)</script>', '"><img src=x onerror=alert(1)>', 'A & B', 'a"b@example.org', 'o', 't', '2026-12-01')`,
    ).run();
    await env.DB.prepare(
      `INSERT INTO needs (id, profile_id, kind, label, note, position, updated_on)
       VALUES ('xn', 'x', 'food', '<b>bold</b>', '</ol><script>x</script>', 1, '2026-12-01')`,
    ).run();
    const body = await (await get("/xss")).text();
    expect(body).not.toMatch(/<script/i);
    expect(body).not.toContain("<img");
    expect(body).not.toContain("<b>bold</b>");
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).toContain("A &amp; B");
    expect(body).toContain('href="mailto:a&quot;b@example.org"');
  });

  it("drops links that fail validation instead of showing them", async () => {
    await env.DB.prepare(
      `INSERT INTO links (id, profile_id, kind, label, url, position) VALUES
        ('bad1', 'x', 'venmo', 'Fake Venmo', 'https://venmo.example.com/u/x', 1),
        ('bad2', 'x', 'other', 'JS', 'javascript:alert(1)', 2),
        ('bad3', 'x', 'paypal', 'Unknown kind', 'https://paypal.me/x', 3),
        ('ok1', 'x', 'other', 'Blog', 'https://example.org/blog', 4)`,
    ).run();
    const body = await (await get("/xss")).text();
    expect(body).not.toContain("Fake Venmo");
    expect(body).not.toContain("javascript:");
    expect(body).not.toContain("Unknown kind");
    expect(body).not.toContain('id="give-h"');
    expect(body).toContain('id="more-h"');
    expect(body).toContain("https://example.org/blog");
  });

  it("a profile with no needs says so plainly", async () => {
    await env.DB.prepare(
      `INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at)
       VALUES ('e', 'empty', 'Empty', 'Intro', 'Area', 'e@example.org', 'o', 't', '2026-12-01T09:00:00Z')`,
    ).run();
    const body = await (await get("/empty")).text();
    expect(body).toContain("Nothing listed right now.");
    expect(body).not.toContain('<ol class="needs">');
    expect(body).toContain('Page last updated <time datetime="2026-12-01">Dec 1, 2026</time>');
  });

  it("a malformed profile row is treated as not found", async () => {
    await env.DB.prepare(
      `INSERT INTO profiles (id, slug, display_name, intro, area, contact_email, owner_email, created_at, updated_at)
       VALUES ('m', 'malformed', 'M', 'I', 'A', 'm@example.org', 'o', 't', 'not-a-date')`,
    ).run();
    expect((await get("/malformed")).status).toBe(404);
  });
});

describe("profile page: ways to act", () => {
  it("every need has an 'I can help with this' email about that need", async () => {
    const body = await (await get("/demo")).text();
    const buttons = body.match(
      /<a class="button" href="mailto:sam@example\.org\?subject=I%20can%20help%3A%20[^"]+"/g,
    );
    expect(buttons).toHaveLength(5); // the sixth, Work, goes to the work email (tested below)
    expect(body).toContain("subject=I%20can%20help%3A%20A%20mailing%20address");
    // Screen readers hear which need each button is for.
    expect(body).toContain(
      'I can help with this<span class="visually-hidden">: A mailing address</span>',
    );
  });

  it("shows a need's optional direct action", async () => {
    const body = await (await get("/demo")).text();
    expect(body).toContain(
      'href="https://buy.stripe.com/test_hotspot" rel="noopener noreferrer">Chip in for a phone hotspot',
    );
    expect(body).toContain(
      'href="https://example.org/resume.pdf" rel="noopener noreferrer">View my resume',
    );
  });

  it("drops a look-alike action link but keeps the need", async () => {
    await env.DB.prepare(
      `UPDATE needs SET action_label = 'Fake pay', action_url = 'https://venmo.example.com/x' WHERE id = 'demo-n4'`,
    ).run();
    const body = await (await get("/demo")).text();
    expect(body).not.toContain("Fake pay");
    expect(body).toContain('<span class="need-label">Food</span>');
  });

  it("has a share section with the page URL, text and email links", async () => {
    const body = await (await get("/demo")).text();
    expect(body).toContain('<h2 id="share-h">Share this page</h2>');
    expect(body).toContain('<p class="url">unhoused-help.app/demo</p>');
    expect(body).toContain('href="sms:?&amp;body=Here');
    expect(body).toContain("https%3A%2F%2Funhoused-help.app%2Fdemo");
    expect(body).toContain('href="mailto:?subject=How%20to%20help%20Sam%20%26%20Pepper');
  });
});

describe("profile page: offers", () => {
  it("has an 'ask first' section with a Can-you-use-this email and the can't-take note", async () => {
    const body = await (await get("/demo")).text();
    expect(body).toContain('<h2 id="offer-h">Have something else to offer?</h2>');
    expect(body).toContain('href="mailto:sam@example.org?subject=Can%20you%20use%20this%3F');
    expect(body).toContain(
      "<strong>What I can't take right now:</strong> Large items or furniture. I have no place to store them.",
    );
    // It sits right after the needs, before Give.
    expect(body.indexOf('id="offer-h"')).toBeLessThan(body.indexOf('id="give-h"'));
  });

  it("leaves out the can't-take line when there isn't one", async () => {
    const body = await (await get("/empty")).text();
    expect(body).toContain('id="offer-h"');
    expect(body).not.toContain("What I can't take right now");
  });
});

describe("profile page: separate work email", () => {
  it("routes the Work need and job offers to the work email, everything else to the contact email", async () => {
    const body = await (await get("/demo")).text();
    expect(body).toContain(
      'href="mailto:sam.jobs@example.org?subject=I%20can%20help%3A%20Work&amp;body=',
    );
    expect(body).toContain(
      'href="mailto:sam@example.org?subject=I%20can%20help%3A%20A%20mailing%20address',
    );
    expect(body).toContain(
      '<p>For job offers: <a href="mailto:sam.jobs@example.org">sam.jobs@example.org</a></p>',
    );
    expect(body).toContain('href="mailto:sam@example.org?subject=Can%20you%20use%20this%3F');
    expect(body).toContain(
      '<p>For help or offers: <a href="mailto:sam@example.org">sam@example.org</a></p>',
    );
    // The work email appears only in work places: the Work button and the work section.
    expect(body.split("sam.jobs@example.org").length - 1).toBe(3);
  });

  it("without a work email, everything uses the contact email and no job-offer line shows", async () => {
    const body = await (await get("/empty")).text();
    expect(body).not.toContain("For job offers");
    expect(body).not.toContain('id="work-h"');
    expect(body).toContain('<p><a href="mailto:e@example.org">e@example.org</a></p>');
  });

  it("shows the work section for a work email even with no resume links", async () => {
    await env.DB.prepare(
      "UPDATE profiles SET work_email = 'jobs@example.org' WHERE slug = 'empty'",
    ).run();
    const body = await (await get("/empty")).text();
    expect(body).toContain('<h2 id="work-h">Help me find work</h2><p>For job offers:');
    expect(body).not.toContain('<ul class="links"></ul>');
    await env.DB.prepare("UPDATE profiles SET work_email = NULL WHERE slug = 'empty'").run();
  });
});

describe("site root", () => {
  it("explains the site to someone who trimmed the link", async () => {
    const res = await get("/");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=60");
    const body = await res.text();
    expect(body).toContain('<h1 id="find-h">Got a card from someone?</h1>');
    expect(body).toContain('<label for="find-name">Name from the card</label>');
    expect(body).not.toMatch(/<script/i);
  });
});

describe("QR card and image", () => {
  it("serves a printable sheet of 8 cards for the profile", async () => {
    const res = await get("/demo/card");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toMatch(/text\/html/);
    const body = await res.text();
    expect(body.match(/<div class="card">/g)).toHaveLength(8);
    expect(body.match(/<svg /g)).toHaveLength(8);
    expect(body).toContain('<p class="title">Help Sam &amp; Pepper</p>');
    expect(body).toContain(
      '<p class="url"><span class="host">unhoused-help.app</span>/<wbr>demo</p>',
    );
    expect(body).toContain("@page { size: letter;");
    expect(body).not.toMatch(/<script/i);
    expect(body).not.toContain("sam@example.org"); // no email on the cards
  });

  it("serves the QR code alone as an SVG image", async () => {
    const res = await get("/demo/qr.svg");
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/svg+xml; charset=utf-8");
    expect(await res.text()).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/);
  });

  it("redirects capitalized card URLs and 404s unknown subpages or profiles", async () => {
    const res = await get("/Demo/Card");
    expect(res.status).toBe(301);
    expect(res.headers.get("Location")).toBe("/demo/card");
    expect((await get("/demo/extra")).status).toBe(404);
    expect((await get("/nobody/card")).status).toBe(404);
    expect((await get("/nobody/qr.svg")).status).toBe(404);
  });
});

describe("publicUrl", () => {
  it("is always https on a real host, even if the request came in over http", () => {
    expect(publicUrl(new URL("http://unhoused-help.app/jerry/card"), "jerry")).toBe(
      "https://unhoused-help.app/jerry",
    );
    expect(publicUrl(new URL("https://unhoused-help.app/jerry"), "jerry")).toBe(
      "https://unhoused-help.app/jerry",
    );
  });

  it("keeps http on a local dev server", () => {
    expect(publicUrl(new URL("http://localhost:8787/demo"), "demo")).toBe(
      "http://localhost:8787/demo",
    );
    expect(publicUrl(new URL("http://127.0.0.1:8787/demo"), "demo")).toBe(
      "http://127.0.0.1:8787/demo",
    );
    expect(publicUrl(new URL("http://[::1]:8787/demo"), "demo")).toBe("http://[::1]:8787/demo");
  });

  it("the card's QR and share links use https when served over http", async () => {
    const res = await handle(new Request("http://unhoused-help.app/demo"), env);
    const body = await res.text();
    expect(body).toContain("https%3A%2F%2Funhoused-help.app%2Fdemo");
    expect(body).not.toContain("http%3A%2F%2F");
  });
});
