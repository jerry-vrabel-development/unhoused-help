import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findPage } from "../src/worker/front.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

describe("finding a page from what's on a card", () => {
  it("takes the name, or the whole link, and forgives capitals, spaces and slashes", () => {
    for (const typed of [
      "demo",
      "  Demo ",
      "/demo/",
      "unhoused-help.app/demo",
      "https://unhoused-help.app/demo",
      "HTTPS://WWW.Unhoused-Help.app/DEMO",
    ]) {
      expect(findPage(typed), typed).toEqual({ kind: "go", slug: "demo" });
    }
    expect(findPage("sam and pepper")).toEqual({ kind: "go", slug: "sam-and-pepper" });
  });

  it("explains instead of guessing when it can't be a name", () => {
    for (const typed of ["<script>", "x", "privacy", "a/b", "https://evil.example/demo"]) {
      expect(findPage(typed)).toEqual({ kind: "bad", typed });
    }
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const made = await makeDb();
  dispose = made.dispose;
  env = { DB: made.db };
});
afterAll(async () => {
  await dispose();
});
const get = (path: string) => handle(new Request(`${ORIGIN}${path}`), env);

describe("the front page", () => {
  it("puts the card holder first, then what this is, the safety promises and how to help", async () => {
    const body = await (await get("/")).text();
    const order = [
      "Got a card from someone?",
      "What this is",
      "How it works",
      "What a page never shows",
      "Getting a page",
      "Help build it",
    ].map((h) => body.indexOf(h));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(body).toContain('<form method="get" action="/">');
    expect(body).toContain(
      'href="https://github.com/jerry-vrabel-development/unhoused-help/blob/main/CONTRIBUTING.md"',
    );
    expect(body).toContain('<meta name="description"');
    expect(body).not.toContain('content="noindex"');
    expect(body).not.toMatch(/<script/i);
  });

  it("the box opens the typed page, and only ever a page on this site", async () => {
    const res = await get("/?name=Demo");
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe("/demo");
    // A page that doesn't exist answers like any wrong address: no list, no hint who exists.
    expect((await get("/?name=nobody-here")).headers.get("Location")).toBe("/nobody-here");
    expect((await get("/?name=https://evil.example/x")).status).toBe(400);
    expect((await get("/?name=%20")).status).toBe(200);
  });

  it("explains a bad name in words, keeps what was typed, and escapes it", async () => {
    const res = await get("/?name=%3Cb%3Ehi%3C%2Fb%3E");
    expect(res.status).toBe(400);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.text();
    expect(body).toContain("isn't a name a page can have");
    expect(body).toContain('value="&lt;b&gt;hi&lt;/b&gt;"');
    expect(body).toContain('aria-invalid="true" aria-describedby="find-msg"');
    expect(body).not.toContain("<b>hi</b>");
  });

  it("a wrong address offers the same box, and isn't indexed", async () => {
    const res = await get("/nobody-here");
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).toContain("There's no page at this address");
    expect(body).toContain('<label for="find-name">Name from the card</label>');
    expect(body).toContain('content="noindex"');
  });
});
