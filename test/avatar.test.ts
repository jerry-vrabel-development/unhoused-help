import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  AVATAR_COLORS,
  avatarSvg,
  contrastRatio,
  describeAvatar,
  formatAvatar,
  initialsOf,
  parseAvatar,
} from "../src/core/avatar.js";
import { toString } from "../src/core/html.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

describe("avatar rules", () => {
  it("only accepts the listed choices", () => {
    expect(parseAvatar("shield|teal|dog")).toEqual({
      shape: "shield",
      color: "teal",
      symbol: "dog",
    });
    expect(formatAvatar({ shape: "hexagon", color: "gold", symbol: "initials" })).toBe(
      "hexagon|gold|initials",
    );
    for (const bad of [
      null,
      "",
      "shield|teal",
      "shield|teal|dog|x",
      "triangle|teal|dog",
      "shield|neon|dog",
      "shield|teal|unicorn",
      "constructor|toString|__proto__",
      "<svg>|teal|dog",
    ]) {
      expect(parseAvatar(bad), String(bad)).toBeNull();
    }
  });

  it("makes initials and words for it", () => {
    expect(initialsOf("Jerry & Bash")).toBe("JB");
    expect(initialsOf("Sam")).toBe("S");
    expect(initialsOf("Ana María López")).toBe("AM");
    expect(describeAvatar({ shape: "shield", color: "teal", symbol: "dog" })).toBe(
      "a dog on a teal shield",
    );
    expect(describeAvatar({ shape: "square", color: "gold", symbol: "initials" })).toBe(
      "initials on a gold rounded square",
    );
  });

  it("every color pair meets WCAG contrast for text (4.5:1)", () => {
    for (const [name, c] of Object.entries(AVATAR_COLORS)) {
      expect(contrastRatio(c.fg, c.bg), name).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("is an image with a name when labeled, hidden from screen readers when not", () => {
    const a = { shape: "circle", color: "blue", symbol: "initials" } as const;
    const named = toString(avatarSvg(a, { size: 96, initials: "<b>", label: "Sam's avatar" }));
    expect(named).toContain('role="img" aria-label="Sam&#39;s avatar"');
    expect(named).toContain("&#60;b&#62;");
    expect(named).not.toContain("<b>");
    expect(named).not.toContain("var(--");
    const decorative = toString(avatarSvg(a, { size: 40, initials: "S" }));
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain("role=");
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";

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
  for (const t of ["members", "sessions", "login_tokens", "rate_limits"]) {
    await db.prepare(`DELETE FROM ${t}`).run();
  }
  await db.prepare("UPDATE profiles SET avatar = NULL").run();
});
function req(path: string, form?: Record<string, string>) {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.88" });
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
  const res = await req("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const stored = async () =>
  (
    await db
      .prepare("SELECT avatar FROM profiles WHERE id = 'demo-profile'")
      .first<{ avatar: string | null }>()
  )?.avatar;

describe("picking an avatar", () => {
  it("the Profile tab has the picker: groups of named choices, nothing on the page yet", async () => {
    await signIn("sam@example.org");
    const page = await (await req("/demo/about")).text();
    expect(page).toContain('<h2 id="avatar-h">Your avatar</h2>');
    expect(page).toContain("Not on your page yet.");
    expect(page).toContain("<legend>Symbol</legend>");
    expect(page).toContain("<legend>Color</legend>");
    expect(page).toContain("<legend>Shape</legend>");
    expect(page).toMatch(/<input type="radio" name="symbol" value="dog">[\s\S]*?<span>Dog<\/span>/);
    expect(page).toMatch(/<input type="radio" name="color" value="teal" checked>/);
    expect(page).not.toContain("Remove avatar");
    expect(await (await req("/demo")).text()).not.toContain('class="avatar-wrap"');
  });

  it("saves, shows it on the public page with a description, and can remove it", async () => {
    await signIn("sam@example.org");
    const res = await req("/demo/about", {
      op: "avatar",
      shape: "shield",
      color: "gold",
      symbol: "dog",
    });
    expect(res.headers.get("Location")).toBe("/demo/about?avatar=saved#avatar-h");
    expect(await stored()).toBe("shield|gold|dog");
    const about = await (await req("/demo/about?avatar=saved")).text();
    expect(about).toContain("Avatar saved. It&#39;s on your page now.");
    expect(about).toContain("On your page now: a dog on a gold shield.");
    expect(about).toMatch(/<input type="radio" name="shape" value="shield" checked>/);
    cookie = "";
    const pub = await (await req("/demo")).text();
    expect(pub).toContain(
      'role="img" aria-label="Sam &amp; Pepper&#39;s avatar: a dog on a gold shield"',
    );
    expect(pub.indexOf('class="avatar-wrap"')).toBeLessThan(pub.indexOf("<h1>"));

    await signIn("sam@example.org");
    expect((await req("/demo/about", { op: "avatar-off" })).headers.get("Location")).toBe(
      "/demo/about?avatar=removed#avatar-h",
    );
    expect(await stored()).toBeNull();
  });

  it("refuses anything not in the lists, and leaves the rest of the profile alone", async () => {
    await signIn("sam@example.org");
    const before = await db
      .prepare("SELECT intro, cant_use FROM profiles WHERE id = 'demo-profile'")
      .first();
    for (const bad of [
      { shape: "triangle", color: "teal", symbol: "dog" },
      { shape: "circle", color: "#ff0000", symbol: "dog" },
      { shape: "circle", color: "teal", symbol: "<script>" },
      { shape: "circle", color: "teal" },
    ]) {
      const res = await req("/demo/about", { op: "avatar", ...bad });
      expect(res.headers.get("Location")).toBe("/demo/about?avatar=invalid#avatar-h");
    }
    expect(await stored()).toBeNull();
    await req("/demo/about", {
      op: "avatar",
      shape: "circle",
      color: "sky",
      symbol: "paw",
      intro: "hacked",
    });
    expect(
      await db.prepare("SELECT intro, cant_use FROM profiles WHERE id = 'demo-profile'").first(),
    ).toEqual(before);
  });

  it("only the signed-in owner can change it", async () => {
    expect(
      (
        await req("/demo/about", { op: "avatar", shape: "circle", color: "teal", symbol: "dog" })
      ).headers.get("Location"),
    ).toBe("/demo/signin");
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Maria00000000000', 'demo-profile', 'maria@example.org', 'Maria', 'active', 1)",
      )
      .run();
    await signIn("maria@example.org");
    expect(
      (
        await req("/demo/about", { op: "avatar", shape: "circle", color: "teal", symbol: "dog" })
      ).headers.get("Location"),
    ).toBe("/demo/team");
    expect(await stored()).toBeNull();
  });
});
