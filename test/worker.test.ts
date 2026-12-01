import { describe, expect, it } from "vitest";
import worker, { SECURITY_HEADERS, handle } from "../src/worker/index.js";

const get = (path: string, method = "GET") =>
  handle(new Request(`https://unhoused-help.app${path}`, { method }));

describe("worker", () => {
  it("GET /health is ok", async () => {
    const res = await get("/health");
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("ok");
  });

  it("unknown paths get a readable 404 page", async () => {
    const res = await get("/nobody-here");
    expect(res.status).toBe(404);
    expect(res.headers.get("Content-Type")).toMatch(/text\/html/);
    const body = await res.text();
    expect(body).toContain('<html lang="en">');
    expect(body).toContain("<h1>Page not found</h1>");
  });

  it("rejects writes", async () => {
    expect((await get("/health", "POST")).status).toBe(405);
  });

  it("every response carries the security headers", async () => {
    for (const res of [await get("/health"), await get("/x"), await get("/x", "DELETE")]) {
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
