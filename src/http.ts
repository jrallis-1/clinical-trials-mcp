#!/usr/bin/env node
/** Node HTTP entry (Docker / VPS). Reads configuration from the environment. */
import { serve } from "@hono/node-server";
import { configFromEnv, createApp } from "./app.js";

const cfg = configFromEnv(process.env);
const port = Number(process.env.PORT ?? 8787);
const app = createApp(cfg);

const server = serve({ fetch: app.fetch, port, hostname: process.env.HOST ?? "127.0.0.1" }, (info) => {
  console.log(
    JSON.stringify({
      msg: "listening",
      port: info.port,
      chat: Boolean(cfg.gemini),
      model: cfg.gemini?.model,
      trustProxy: cfg.trustProxy,
      chatLimits: cfg.chatLimits,
    }),
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
