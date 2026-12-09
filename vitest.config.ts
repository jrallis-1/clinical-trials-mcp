import { defineConfig } from "vitest/config";

// `vitest run --mode live` enables the live smoke test against the real public APIs.
export default defineConfig(({ mode }) => ({
  test: {
    env: mode === "live" ? { LIVE: "1" } : {},
  },
}));
