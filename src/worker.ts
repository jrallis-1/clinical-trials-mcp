/**
 * Cloudflare Workers entry. Configuration comes from Worker vars/secrets
 * (wrangler secret put GEMINI_API_KEY). The app is built once per isolate.
 */
import type { Hono } from "hono";
import { configFromEnv, createApp } from "./app.js";

let app: Hono | undefined;

export default {
  fetch(request: Request, env: Record<string, string | undefined>, ctx: unknown) {
    app ??= createApp({ ...configFromEnv(env), trustProxy: true });
    return app.fetch(request, env, ctx as never);
  },
};
