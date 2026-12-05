import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Most test files start a real local Workers runtime with a fresh D1 and every migration.
    // When many start at once, the first query in a file can take several seconds.
    testTimeout: 20_000,
    hookTimeout: 30_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // Just under what the suite reaches (Dec 5, 2026: lines 99.47, branches 91.83,
      // statements 98.01), so coverage can only go up.
      thresholds: { lines: 99, functions: 100, branches: 91.5, statements: 97.5 },
    },
  },
});
