import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { RESUME_LIMITS, checkPdf } from "../src/core/resume.js";
import { type Env, handle } from "../src/worker/index.js";
import { makeDb } from "./helpers/db.js";

const pdf = () => new Uint8Array(readFileSync("test/fixtures/tiny.pdf"));
const enc = (s: string) => new TextEncoder().encode(s);

describe("checking a résumé file", () => {
  it("accepts a real PDF", () => {
    expect(checkPdf(pdf())).toEqual({ ok: true });
  });

  it("refuses empty, oversized, disguised and cut-off files", () => {
    expect(checkPdf(new Uint8Array())).toEqual({ ok: false, reason: "empty" });
    const big = new Uint8Array(RESUME_LIMITS.bytes + 1);
    big.set(pdf());
    expect(checkPdf(big)).toEqual({ ok: false, reason: "too-big" });
    for (const fake of [
      enc("<html><script>alert(1)</script></html>"),
      enc("%PDF-1.4 but it never ends"),
      new Uint8Array(readFileSync("test/fixtures/plain.jpg")),
      pdf().subarray(0, 40),
    ]) {
      expect(checkPdf(fake)).toEqual({ ok: false, reason: "not-pdf" });
    }
  });
});

const ORIGIN = "https://unhoused-help.app";
let env: Env;
let db: D1Database;
let files: R2Bucket;
let dispose: () => Promise<void>;
let sent: { text: string }[] = [];
let cookie = "";

beforeAll(async () => {
  const made = await makeDb();
  db = made.db;
  files = made.photos;
  dispose = made.dispose;
  env = {
    DB: db,
    PHOTOS: files,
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
  await db.batch([
    db.prepare("DELETE FROM sessions"),
    db.prepare("DELETE FROM rate_limits"),
    db.prepare("DELETE FROM members"),
    db.prepare("UPDATE profiles SET resume_key = NULL"),
  ]);
  for (const o of (await files.list()).objects) await files.delete(o.key);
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
function upload(bytes: Uint8Array | null, op = "resume", e: Env = env) {
  const form = new FormData();
  form.set("op", op);
  if (bytes !== null) form.set("resume", new File([bytes], "resume.pdf"));
  const h = new Headers({ "Sec-Fetch-Site": "same-origin" });
  if (cookie) h.set("Cookie", cookie);
  return handle(new Request(`${ORIGIN}/demo/about`, { method: "POST", body: form, headers: h }), e);
}
async function signIn(email: string): Promise<void> {
  cookie = "";
  sent = [];
  await req("/demo/signin", { email });
  const token = /\?token=([A-Za-z0-9_-]{43})/.exec(sent.at(-1)?.text ?? "")?.[1] ?? "";
  cookie =
    ((await req("/demo/signin", { token })).headers.get("Set-Cookie") ?? "").split(";")[0] ?? "";
}
const stored = async () => (await files.list()).objects.map((o) => o.key);

describe("uploading a résumé", () => {
  it("the Profile tab offers it with a warning about phone numbers and addresses", async () => {
    await signIn("sam@example.org");
    const page = await (await req("/demo/about")).text();
    expect(page).toContain('<h2 id="resume-h">Your résumé (optional)</h2>');
    expect(page).toContain("take out your phone number and home address");
    expect(page).toContain('accept="application/pdf" aria-describedby="resume-warn"');
    expect(page).toContain('<label for="resume-file">');
    expect(await (await req("/demo")).text()).not.toContain("/demo/resume.pdf");
  });

  it("stores it, shows it under Help me find work, and serves it as a PDF and nothing else", async () => {
    await signIn("sam@example.org");
    const res = await upload(pdf());
    expect(res.headers.get("Location")).toBe("/demo/about?resume=saved#resume-h");
    const keys = await stored();
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^resumes\/demo-profile\/[0-9a-f-]{36}$/);

    cookie = "";
    const pub = await (await req("/demo")).text();
    const work = pub.slice(pub.indexOf('id="work-h"'));
    expect(work).toContain('<a href="/demo/resume.pdf" rel="noopener noreferrer">My résumé (PDF)');

    const served = await req("/demo/resume.pdf");
    expect(served.status).toBe(200);
    expect(served.headers.get("Content-Type")).toBe("application/pdf");
    expect(served.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(served.headers.get("Content-Disposition")).toBe('inline; filename="demo-resume.pdf"');
    expect([...new Uint8Array(await served.arrayBuffer())]).toEqual([...pdf()]);
  });

  it("replacing deletes the old file, and removing takes it off the page and out of storage", async () => {
    await signIn("sam@example.org");
    await upload(pdf());
    const first = await stored();
    await upload(pdf());
    const second = await stored();
    expect(second).toHaveLength(1);
    expect(second[0]).not.toBe(first[0]);
    const page = await (await req("/demo/about?resume=saved")).text();
    expect(page).toContain("Résumé saved.");
    expect(page).toContain("Replace résumé");

    const off = await upload(null, "resume-off");
    expect(off.headers.get("Location")).toBe("/demo/about?resume=removed#resume-h");
    expect(await stored()).toEqual([]);
    expect((await req("/demo/resume.pdf")).status).toBe(404);
    expect(await (await req("/demo")).text()).not.toContain("/demo/resume.pdf");
  });

  it("refuses files that aren't PDFs, empty uploads and big files, and stores nothing", async () => {
    await signIn("sam@example.org");
    const big = new Uint8Array(RESUME_LIMITS.bytes + 10);
    big.set(pdf());
    for (const [bytes, result] of [
      [enc("<html><script>alert(1)</script></html>"), "not-pdf"],
      [null, "empty"],
      [big, "too-big"],
    ] as const) {
      expect((await upload(bytes)).headers.get("Location")).toBe(
        `/demo/about?resume=${result}#resume-h`,
      );
    }
    expect(await stored()).toEqual([]);
    expect(await (await req("/demo/about?resume=not-pdf")).text()).toContain("isn&#39;t a PDF");
  });

  it("only the signed-in owner can upload one", async () => {
    expect((await upload(pdf())).headers.get("Location")).toBe("/demo/signin");
    await db
      .prepare(
        "INSERT INTO members (id, profile_id, email, display_name, status, created_at) VALUES ('m-Res0000000000000', 'demo-profile', 'res@example.org', 'Res', 'active', 1)",
      )
      .run();
    await signIn("res@example.org");
    expect((await upload(pdf())).headers.get("Location")).toBe("/demo/team");
    expect(await stored()).toEqual([]);
  });

  it("without storage, the form is replaced by a note", async () => {
    await signIn("sam@example.org");
    const off: Env = { DB: db, EMAIL: env.EMAIL as SendEmail };
    const page = await (
      await handle(new Request(`${ORIGIN}/demo/about`, { headers: { Cookie: cookie } }), off)
    ).text();
    expect(page).toContain("Résumé uploads aren't available right now.");
    expect((await upload(pdf(), "resume", off)).headers.get("Location")).toBe(
      "/demo/about?resume=off#resume-h",
    );
    expect((await handle(new Request(`${ORIGIN}/demo/resume.pdf`), off)).status).toBe(404);
  });

  it("deleting the page deletes the résumé file too", async () => {
    await signIn("sam@example.org");
    await upload(pdf());
    expect(await stored()).toHaveLength(1);
    await req("/demo/data", { op: "delete", confirm: "demo" });
    expect(await stored()).toEqual([]);
  });
});
