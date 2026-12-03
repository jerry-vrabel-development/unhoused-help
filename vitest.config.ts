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
      exclude: ["src/core/index.ts"],
      // Just under what the suite reaches (Dec 3, 2026), so coverage can only go up.
      thresholds: { lines: 99, functions: 100, branches: 91, statements: 97 },
    },
  },
});
