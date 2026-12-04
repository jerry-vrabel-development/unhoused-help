import { describe, expect, it } from "vitest";
import * as entry from "../src/worker/index.js";

describe("the Worker's entry file", () => {
  // The Workers runtime reads every named export of the entry file as a possible handler
  // (an object or a class) and refuses to start if one is a plain number or string. Tests
  // don't run that check, so a stray `export const LIMIT = 20` once broke `npm run dev`
  // while every test still passed. Keep constants in their own modules.
  it("exports only functions and objects, so the runtime will start", () => {
    const bad = Object.entries(entry as Record<string, unknown>)
      .filter(
        ([, value]) => typeof value !== "function" && (typeof value !== "object" || value === null),
      )
      .map(([name]) => name);
    expect(bad).toEqual([]);
  });
});
