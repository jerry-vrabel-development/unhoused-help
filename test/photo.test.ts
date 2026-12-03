import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PHOTO_LIMITS, cleanPhoto, displaySize, orientationSegment } from "../src/core/photo.js";
import { type Env, handle } from "../src/worker/index.js";
import { PHOTO_UPLOADS_PER_DAY } from "../src/worker/photo.js";
import { makeDb } from "./helpers/db.js";

const fixture = (name: string) => new Uint8Array(readFileSync(`test/fixtures/${name}`));
const text = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join("");

describe("cleaning photos", () => {
  it("strips GPS and every other bit of EXIF from a phone-style JPEG, keeping orientation", () => {
    const input = fixture("gps.jpg");
    // The fixture really does carry location and markers.
    expect(text(input)).toContain("Exif");
    expect(text(input)).toContain("SECRET-EXIF-MARKER");
    expect(text(input)).toContain("COMMENT-MARKER");
    const r = cleanPhoto(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.photo).toMatchObject({ type: "image/jpeg", width: 12, height: 8, orientation: 6 });
    const out = text(r.photo.bytes);
    // The only EXIF left is the one we wrote: orientation and nothing else.
    expect(out.split("Exif").length - 1).toBe(1);
    expect(out).toContain(text(orientationSegment(6)));
    expect(out).not.toContain("SECRET-EXIF-MARKER");
    expect(out).not.toContain("PhoneMaker");
    expect(out).not.toContain("COMMENT-MARKER");
    // Still a complete JPEG: starts with SOI, ends with EOI, and is smaller.
    expect([...r.photo.bytes.subarray(0, 2)]).toEqual([0xff, 0xd8]);
    expect([...r.photo.bytes.subarray(-2)]).toEqual([0xff, 0xd9]);
    expect(r.photo.bytes.length).toBeLessThan(input.length);
    // Cleaning again changes nothing, and still reads the orientation we kept.
    const again = cleanPhoto(r.photo.bytes);
    expect(again.ok && [...again.photo.bytes]).toEqual([...r.photo.bytes]);
    expect(again.ok && again.photo.orientation).toBe(6);
  });

  it("strips text, iTXt and eXIf chunks from a PNG and keeps it valid", () => {
    const input = fixture("text.png");
    for (const m of ["SECRET-PNG-MARKER", "SECRET-ITXT-MARKER", "SECRET-PNGEXIF-MARKER"]) {
      expect(text(input)).toContain(m);
    }
    const r = cleanPhoto(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.photo).toMatchObject({ type: "image/png", width: 10, height: 6, orientation: 1 });
    const out = text(r.photo.bytes);
    for (const m of ["SECRET", "tEXt", "iTXt", "eXIf"]) expect(out).not.toContain(m);
    expect(out).toContain("IHDR");
    expect(out).toContain("IDAT");
    expect(out.endsWith("IEND\xaeB`\x82")).toBe(true);
  });

  it("keeps a plain JPEG drawable, with orientation 1 and no EXIF added", () => {
    const r = cleanPhoto(fixture("plain.jpg"));
    expect(r.ok && r.photo).toMatchObject({ width: 7, height: 5, orientation: 1 });
    expect(r.ok && text(r.photo.bytes)).not.toContain("Exif");
  });

  it("refuses anything that isn't a well-formed JPEG or PNG", () => {
    const jpeg = fixture("gps.jpg");
    const png = fixture("text.png");
    const bad: [string, Uint8Array][] = [
      ["empty", new Uint8Array()],
      ["text", new TextEncoder().encode("hello")],
      ["svg", new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')],
      ["gif", new TextEncoder().encode("GIF89a......")],
      ["truncated jpeg", jpeg.subarray(0, 40)],
      ["jpeg header only", jpeg.subarray(0, 4)],
      ["truncated png", png.subarray(0, 30)],
      [
        "png without IHDR first",
        new Uint8Array([...png.subarray(0, 8), 0, 0, 0, 0, 0x49, 0x45, 0x4e, 0x44, 0, 0, 0, 0]),
      ],
      ["too big", new Uint8Array(PHOTO_LIMITS.bytes + 1).fill(0xff)],
    ];
    for (const [name, bytes] of bad) expect(cleanPhoto(bytes).ok, name).toBe(false);
    expect(
      cleanPhoto(new Uint8Array()).ok
        ? ""
        : (cleanPhoto(new Uint8Array()) as { error: string }).error,
    ).toBe("Choose a photo first.");
  });

  it("handles the JPEG kinds phones and editors make: progressive, restart markers", () => {
    const r = cleanPhoto(fixture("progressive.jpg"));
    expect(r.ok && r.photo).toMatchObject({
      type: "image/jpeg",
      width: 40,
      height: 24,
      orientation: 8,
    });
    // Still progressive (SOF2), with its restart markers, and no EXIF but our own orientation.
    const out = r.ok ? r.photo.bytes : new Uint8Array();
    expect(text(out)).toContain("\xff\xc2");
    expect(text(out)).toMatch(/\xff[\xd0-\xd7]/);
    expect(text(out).split("Exif").length - 1).toBe(1);
    expect(text(out)).toContain(text(orientationSegment(8)));
  });

  it("reads orientation from little-endian EXIF too, and treats EXIF without it as upright", () => {
    const none = cleanPhoto(fixture("no-orientation.jpg"));
    expect(none.ok && none.photo.orientation).toBe(1);
    expect(none.ok && text(none.photo.bytes)).not.toContain("NO-ORIENT-MARKER");
    expect(none.ok && text(none.photo.bytes)).not.toContain("Exif");
    // A little-endian ("II") EXIF block saying orientation 3, put into a plain JPEG.
    const tiff = [
      0x49, 0x49, 0x2a, 0x00, 0x08, 0, 0, 0, 0x01, 0x00, 0x12, 0x01, 0x03, 0x00, 0x01, 0, 0, 0,
      0x03, 0x00, 0, 0, 0, 0, 0, 0,
    ];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const app1 = [0xff, 0xe1, 0x00, body.length + 2, ...body];
    const plain = fixture("plain.jpg");
    const withExif = new Uint8Array([...plain.subarray(0, 2), ...app1, ...plain.subarray(2)]);
    const r = cleanPhoto(withExif);
    expect(r.ok && r.photo.orientation).toBe(3);
  });

  it("refuses an image too large to draw safely, whatever the file size", () => {
    // Same small file, but its frame header claims 9000 × 8 pixels: an "image bomb".
    const bytes = new Uint8Array(fixture("plain.jpg"));
    let i = 2;
    while (i < bytes.length && !(bytes[i] === 0xff && bytes[i + 1] === 0xc0)) i++;
    expect(i).toBeLessThan(bytes.length);
    bytes[i + 7] = 9000 >> 8;
    bytes[i + 8] = 9000 & 0xff;
    expect(cleanPhoto(bytes).ok).toBe(false);
  });

  it("knows the upright size", () => {
    expect(displaySize({ width: 12, height: 8, orientation: 6 })).toEqual({ width: 8, height: 12 });
    expect(displaySize({ width: 12, height: 8, orientation: 3 })).toEqual({ width: 12, height: 8 });
    expect(orientationSegment(8)).toHaveLength(36);
  });
});

/* ---------- Through the worker, with local D1 and R2 ---------- */

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let photos: R2Bucket;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  photos = made.photos;
  dispose = made.dispose;
  env = {
    DB: db,
    PHOTOS: photos,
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
  await db
    .prepare(
      "UPDATE profiles SET avatar = NULL, photo_key = NULL, photo_alt = NULL, photo_type = NULL, photo_width = NULL, photo_height = NULL",
    )
    .run();
  const listed = await photos.list();
  for (const o of listed.objects) await photos.delete(o.key);
});

function headers(): Headers {
  const h = new Headers({ "Sec-Fetch-Site": "same-origin", "CF-Connecting-IP": "192.0.2.77" });
  if (cookie) h.set("Cookie", cookie);
  return h;
}
function get(path: string, e: Env = env) {
  return handle(new Request(`${ORIGIN}${path}`, { headers: headers() }), e);
}
function post(path: string, form: Record<string, string>) {
  return handle(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      body: new URLSearchParams(form),
      headers: headers(),
    }),
    env,
  );
}
function upload(
  file: Uint8Array | null,
  alt: string,
  opts: { name?: string; op?: string; e?: Env } = {},
) {
  const form = new FormData();
  form.set("op", opts.op ?? "photo");
  form.set("alt", alt);
  if (file !== null) form.set("photo", new File([file], opts.name ?? "IMG_0001.jpg"));
  return handle(
    new Request(`${ORIGIN}/demo/about`, { method: "POST", body: form, headers: headers() }),
    opts.e ?? env,
  );
}
async function signIn(email: string): Promise<void> {
  cookie = "";
  sent = [];
  await post("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  const res = await post("/demo/signin", { token });
  cookie = (res.headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const row = () =>
  db
    .prepare(
      "SELECT photo_key, photo_type, photo_alt, photo_width, photo_height FROM profiles WHERE id = 'demo-profile'",
    )
    .first<{
      photo_key: string | null;
      photo_type: string | null;
      photo_alt: string | null;
      photo_width: number | null;
      photo_height: number | null;
    }>();
const stored = async () => (await photos.list()).objects.map((o) => o.key);

describe("adding a photo", () => {
  it("the Profile tab offers it with the warning, and the public page has none yet", async () => {
    await signIn("sam@example.org");
    const page = await (await get("/demo/about")).text();
    expect(page).toContain('<h2 id="photo-h">Your photo (optional)</h2>');
    expect(page).toContain("a photo lets people recognize you in person");
    expect(page).toContain('enctype="multipart/form-data"');
    expect(page).toContain('accept="image/jpeg,image/png"');
    expect(page).toContain('<label for="photo-alt">');
    expect(page).not.toContain("Remove photo");
    expect(await (await get("/demo")).text()).not.toContain('class="photo"');
  });

  it("stores a cleaned copy with no location, serves it upright, and shows it on the page", async () => {
    await signIn("sam@example.org");
    const res = await upload(fixture("gps.jpg"), "  Sam smiling,\n with Pepper  ");
    expect(res.headers.get("Location")).toBe("/demo/about?photo=saved#photo-h");
    const r = await row();
    expect(r).toMatchObject({
      photo_type: "image/jpeg",
      photo_alt: "Sam smiling, with Pepper",
      // Taken sideways (orientation 6): 12×8 as stored, 8×12 upright.
      photo_width: 8,
      photo_height: 12,
    });
    expect(r?.photo_key).toMatch(/^photos\/demo-profile\/[0-9a-f-]{36}$/);
    // What's in storage is the cleaned file, not the upload.
    const object = await photos.get(r?.photo_key ?? "");
    const bytes = new Uint8Array(await (object as R2ObjectBody).arrayBuffer());
    const cleaned = cleanPhoto(fixture("gps.jpg"));
    expect(cleaned.ok && [...cleaned.photo.bytes]).toEqual([...bytes]);
    expect(text(bytes)).not.toContain("SECRET-EXIF-MARKER");
    expect(text(bytes)).not.toContain("IMG_0001");

    const about = await (await get("/demo/about?photo=saved")).text();
    expect(about).toContain("Photo saved. It&#39;s on your page now, with location data removed.");
    expect(about).toContain("Your photo shows on your page instead.");
    expect(about).toContain("Replace photo");

    cookie = "";
    const pub = await (await get("/demo")).text();
    const version = (r?.photo_key ?? "").slice(-8);
    expect(pub).toContain(
      `<img class="photo" src="/demo/photo?v=${version}" alt="Sam smiling, with Pepper" width="8" height="12">`,
    );
    expect(pub).not.toContain('role="img"'); // the photo replaces the avatar
    const served = await get(`/demo/photo?v=${version}`);
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("image/jpeg");
    expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...bytes]);
  });

  it("accepts a PNG, and replacing deletes the old file", async () => {
    await signIn("sam@example.org");
    await upload(fixture("gps.jpg"), "First photo");
    const first = await stored();
    expect(first).toHaveLength(1);
    expect(
      (await upload(fixture("text.png"), "Second photo", { name: "a.png" })).headers.get(
        "Location",
      ),
    ).toBe("/demo/about?photo=saved#photo-h");
    const second = await stored();
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    expect(await row()).toMatchObject({
      photo_type: "image/png",
      photo_width: 10,
      photo_height: 6,
    });
    const served = await get("/demo/photo");
    expect(served.headers.get("Content-Type")).toBe("image/png");
    expect(text(new Uint8Array(await served.arrayBuffer()))).not.toContain("SECRET");
  });

  it("removing takes it off the page and out of storage, and the avatar comes back", async () => {
    await signIn("sam@example.org");
    await post("/demo/about", { op: "avatar", shape: "circle", color: "teal", symbol: "dog" });
    await upload(fixture("gps.jpg"), "Sam");
    expect(await (await get("/demo")).text()).not.toContain('role="img"');
    const res = await upload(null, "", { op: "photo-off" });
    expect(res.headers.get("Location")).toBe("/demo/about?photo=removed#photo-h");
    expect(await row()).toMatchObject({ photo_key: null, photo_alt: null, photo_type: null });
    expect(await stored()).toEqual([]);
    expect((await get("/demo/photo")).status).toBe(404);
    expect(await (await get("/demo")).text()).toContain("a dog on a teal circle");
  });

  it("refuses a missing or unsafe description, and files that aren't photos", async () => {
    await signIn("sam@example.org");
    const cases: [Uint8Array | null, string, string][] = [
      [fixture("gps.jpg"), "", "need-alt"],
      [fixture("gps.jpg"), "x".repeat(151), "need-alt"],
      [fixture("gps.jpg"), "Me at 1234 N Sheridan Rd", "alt-unsafe"],
      [fixture("gps.jpg"), "Every night by the lake", "alt-unsafe"],
      [fixture("gps.jpg"), "Call 773-555-0123", "alt-unsafe"],
      [null, "Sam", "empty"],
      [
        new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
        "Sam",
        "unreadable",
      ],
      [new TextEncoder().encode("<html>hi</html>"), "Sam", "unreadable"],
    ];
    for (const [file, alt, result] of cases) {
      const res = await upload(file, alt);
      expect(res.headers.get("Location"), `${alt} → ${result}`).toBe(
        `/demo/about?photo=${result}#photo-h`,
      );
    }
    expect((await row())?.photo_key).toBeNull();
    expect(await stored()).toEqual([]);
    expect(await (await get("/demo/about?photo=alt-unsafe")).text()).toContain(
      "Please leave those out.",
    );
    // Unknown results in the address show nothing.
    expect(await (await get("/demo/about?photo=constructor")).text()).not.toContain(
      'class="notice" role="status"',
    );
  });

  it("refuses an oversized upload before reading it", async () => {
    await signIn("sam@example.org");
    const big = new Uint8Array(PHOTO_LIMITS.bytes + 100 * 1024);
    big.set(fixture("gps.jpg"));
    const res = await upload(big, "Sam");
    expect(res.headers.get("Location")).toBe("/demo/about?photo=too-big#photo-h");
    expect(await stored()).toEqual([]);
  });

  it("only the signed-in owner can add or remove one", async () => {
    // Not signed in: sent to sign in, nothing stored.
    expect((await upload(fixture("gps.jpg"), "x")).headers.get("Location")).toBe("/demo/signin");
    // Another site posting the form: refused.
    const h = new Headers({ "Sec-Fetch-Site": "cross-site" });
    const form = new FormData();
    form.set("op", "photo");
    expect(
      (
        await handle(
          new Request(`${ORIGIN}/demo/about`, { method: "POST", body: form, headers: h }),
          env,
        )
      ).status,
    ).toBe(403);
    // A team member: sent to the team page.
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Lee0000000000000', 'demo-profile', 'lee@example.org', 'Lee', 'active', 1)",
      )
      .run();
    await signIn("lee@example.org");
    expect(cookie).not.toBe("");
    expect((await upload(fixture("gps.jpg"), "x")).headers.get("Location")).toBe("/demo/team");
    expect(await stored()).toEqual([]);
  });

  it("without the storage binding, the form is replaced by a note and uploads are refused", async () => {
    await signIn("sam@example.org");
    const off: Env = { DB: db };
    const page = await (await get("/demo/about", off)).text();
    expect(page).toContain("Photo uploads aren't available right now.");
    expect(page).not.toContain('enctype="multipart/form-data"');
    expect((await upload(fixture("gps.jpg"), "Sam", { e: off })).headers.get("Location")).toBe(
      "/demo/about?photo=off#photo-h",
    );
    expect((await get("/demo/photo", off)).status).toBe(404);
  });

  it("limits uploads per day", async () => {
    await signIn("sam@example.org");
    for (let i = 0; i < PHOTO_UPLOADS_PER_DAY; i++) await upload(fixture("plain.jpg"), "Sam");
    expect((await upload(fixture("plain.jpg"), "Sam")).headers.get("Location")).toBe(
      "/demo/about?photo=busy#photo-h",
    );
    expect(await stored()).toHaveLength(1);
  });

  it("serves nothing for a profile without a photo, or one that doesn't exist", async () => {
    expect((await get("/demo/photo")).status).toBe(404);
    expect((await get("/nobody-here/photo")).status).toBe(404);
  });
});
