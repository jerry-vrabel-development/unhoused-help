import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type Env, handle } from "../src/worker/index.js";
import { createInvite } from "../src/worker/start.js";
import { makeDb } from "./helpers/db.js";

/**
 * When a form comes back with mistakes: the title starts with "Error: " (screen readers read it
 * first), and forms with fields get a list at the top where each mistake links to its field.
 */

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";
let ip = "198.19.2.1";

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
  sent = [];
  ip = `198.19.2.${String(Math.floor(Math.random() * 200) + 1)}`;
  for (const t of ["sessions", "login_tokens", "rate_limits", "members"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
});

function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": ip });
  if (cookie) h.set("Cookie", cookie);
  return handle(
    new Request(
      `${ORIGIN}${path}`,
      form ? { method: "POST", body: new URLSearchParams(form), headers: h } : { headers: h },
    ),
    env,
  );
}
async function signInOwner(): Promise<void> {
  await req("/demo/signin", { email: "sam@example.org" });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  cookie =
    ((await req("/demo/signin", { token })).headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const titleOf = (body: string) => /<title>([^<]*)<\/title>/.exec(body)?.[1] ?? "";
/** The links in the error list, and whether each one's target is on the page. */
function listLinks(body: string): { target: string; exists: boolean }[] {
  const start = body.indexOf('id="problems"');
  if (start === -1) return [];
  const list = body.slice(start, body.indexOf("</ul></div>", start));
  return [...list.matchAll(/href="#([^"]+)"/g)].map((m) => ({
    target: m[1] ?? "",
    exists: body.includes(`id="${m[1] ?? ""}"`),
  }));
}

describe("forms that come back with mistakes", () => {
  it("join: an Error title, and a list linking to each wrong field", async () => {
    const clean = await (await req("/demo/join")).text();
    expect(titleOf(clean)).toBe("Join the support team");
    expect(clean).not.toContain('id="problems"');

    const res = await req("/demo/join", { name: "", email: "nope" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(titleOf(body)).toBe("Error: Join the support team");
    expect(body).toContain("<h2>Please fix these to ask to join</h2>");
    const links = listLinks(body);
    expect(links.map((l) => l.target)).toEqual(["join-name", "join-email"]);
    expect(links.every((l) => l.exists)).toBe(true);
  });

  it("invite setup: an Error title, and a list linking to each wrong field", async () => {
    const invite = await createInvite(db, Date.now());
    const clean = await (await req(`/start?invite=${invite}`)).text();
    expect(titleOf(clean)).toBe("Set up your page");

    const res = await req("/start", {
      invite,
      slug: "demo", // taken
      displayName: "",
      area: "1200 W Pratt Ave",
      intro: "",
      ownerEmail: "nope",
      contactEmail: "",
    });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(titleOf(body)).toBe("Error: Set up your page");
    expect(body).toContain("<h2>Please fix these to set up your page</h2>");
    const links = listLinks(body);
    expect(links.length).toBeGreaterThanOrEqual(4);
    expect(links.every((l) => l.exists)).toBe(true);
  });

  it("Say thank you: the Needs page title says Error, with a list inside the box", async () => {
    await signInOwner();
    const res = await req("/demo/thanks", { name: "", email: "nope", need: "" });
    expect(res.status).toBe(400);
    const body = await res.text();
    expect(titleOf(body)).toBe("Error: Your needs");
    expect(body).toContain("<h3>Not sent yet: please fix these</h3>");
    const links = listLinks(body);
    expect(links.map((l) => l.target)).toContain("thanks-email");
    expect(links.every((l) => l.exists)).toBe(true);
  });

  it("the editor's blocked save, sign-in, Your data and the front page box all say Error in the title", async () => {
    expect(titleOf(await (await req("/demo/signin", { email: "nope" })).text())).toBe(
      "Error: Sign in",
    );
    expect(titleOf(await (await req("/?name=%3Cx%3E")).text())).toMatch(/^Error: /);
    expect(titleOf(await (await req("/")).text())).not.toMatch(/^Error: /);

    await signInOwner();
    const blocked = await req("/demo/edit", {
      section: "needs",
      op: "save",
      ids: "demo-n1",
      "need:demo-n1:label": "Housing",
      "need:demo-n1:kind": "housing",
      "need:demo-n1:note": "Call 312-555-0142",
      "need:demo-n1:active": "1",
    });
    expect(titleOf(await blocked.text())).toBe("Error: Your needs");
    expect(titleOf(await (await req("/demo/edit")).text())).toBe("Your needs");

    const wrong = await req("/demo/data", { op: "delete", confirm: "nope" });
    expect(titleOf(await wrong.text())).toBe("Error: Your data");
    expect(titleOf(await (await req("/demo/data")).text())).toBe("Your data");
  });
});
