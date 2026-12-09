import { describe, expect, it } from "vitest";
import { type AppConfig, configFromEnv, createApp } from "../src/app.js";
import { verifyTurnstile } from "../src/turnstile.js";
import { fakeFetch } from "./helpers.js";

const verdict = (success: boolean) =>
  (async () => new Response(JSON.stringify({ success }))) as unknown as typeof fetch;

describe("turnstile", () => {
  it("verifies a token with Cloudflare and fails closed", async () => {
    const cfg = { siteKey: "k", secret: "s" };
    expect(await verifyTurnstile(cfg, "tok", "1.2.3.4", verdict(true))).toBe(true);
    expect(await verifyTurnstile(cfg, "tok", "1.2.3.4", verdict(false))).toBe(false);
    expect(await verifyTurnstile(cfg, "", "1.2.3.4", verdict(true))).toBe(false);
    const broken = (async () => {
      throw new Error("down");
    }) as unknown as typeof fetch;
    expect(await verifyTurnstile(cfg, "tok", undefined, broken)).toBe(false);
  });

  it("is off without keys, and when on, /api/chat needs a token and the page carries the site key", async () => {
    expect(configFromEnv({}).turnstile).toBeUndefined();
    const cfg: AppConfig = {
      ...configFromEnv({ TURNSTILE_SITEKEY: "site-123", TURNSTILE_SECRET: "sec" }),
      gemini: { apiKey: "x", model: "m" },
      http: { fetch: fakeFetch(), retries: 0 },
    };
    const app = createApp(cfg);
    const res = await app.request("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "any trials?" }),
    });
    expect(res.status).toBe(403);
    const page = await (await app.request("/")).text();
    expect(page).toContain('"site-123"');
    expect(page).not.toContain("__TS_KEY__");
  });
});
