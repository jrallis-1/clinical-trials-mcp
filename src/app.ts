/**
 * The HTTP app (runs on Node and on Cloudflare Workers):
 *   GET  /          demo UI
 *   POST /mcp       MCP over Streamable HTTP (stateless, JSON responses)
 *   POST /api/chat  Gemini agent that uses the MCP tools; streams its steps as NDJSON
 *   GET  /info, /health
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { stream } from "hono/streaming";
import { type AgentEvent, type GeminiConfig, runAgent } from "./agent.js";
import type { HttpOptions } from "./clients/http.js";
import { clientIp, type LimitConfig, RateLimiter } from "./ratelimit.js";
import { createServer, SERVER_INFO } from "./server.js";
import { PAGE } from "./ui.js";

export interface AppConfig {
  gemini?: GeminiConfig;
  chatLimits: LimitConfig;
  mcpLimits: LimitConfig;
  trustProxy: boolean;
  /** Read the client IP from this one header only (Workers: cf-connecting-ip, set by Cloudflare). */
  ipHeader?: string;
  openFdaApiKey?: string;
  http?: HttpOptions;
  heartbeatMs?: number;
}

type Env = Record<string, string | undefined>;

export function configFromEnv(env: Env): AppConfig {
  const n = (key: string, fallback: number) => (env[key] ? Number(env[key]) : fallback);
  return {
    gemini: env.GEMINI_API_KEY
      ? { apiKey: env.GEMINI_API_KEY, model: env.GEMINI_MODEL ?? "gemini-flash-latest" }
      : undefined,
    chatLimits: { perIp: n("CHAT_PER_IP_PER_HOUR", 20), windowMs: 3_600_000, dailyCap: n("CHAT_DAILY_CAP", 300) },
    mcpLimits: { perIp: n("MCP_PER_IP_PER_MIN", 60), windowMs: 60_000, dailyCap: n("MCP_DAILY_CAP", 20_000) },
    trustProxy: env.TRUST_PROXY === "1",
    openFdaApiKey: env.OPENFDA_API_KEY || undefined,
  };
}

async function connectedClient(http?: HttpOptions, openFdaApiKey?: string): Promise<Client> {
  const server = createServer(http, openFdaApiKey);
  const client = new Client({ name: "demo-agent", version: SERVER_INFO.version });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}

export function createApp(cfg: AppConfig): Hono {
  const app = new Hono();
  const chatLimiter = new RateLimiter(cfg.chatLimits);
  const mcpLimiter = new RateLimiter(cfg.mcpLimits);
  const ip = (headers: Headers) =>
    cfg.ipHeader ? (headers.get(cfg.ipHeader) ?? "unknown") : clientIp(headers, cfg.trustProxy);

  app.use(
    "/mcp",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowHeaders: ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"],
      exposeHeaders: ["mcp-session-id"],
    }),
  );

  app.use(
    "*",
    secureHeaders({
      // the demo page is one self-contained document with an inline script and style
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
      crossOriginResourcePolicy: false, // /mcp is meant to be called from other origins
    }),
  );

  app.get("/", (c) => c.html(PAGE));
  app.get("/health", (c) => c.json({ ok: true }));
  app.get("/info", (c) => {
    const url = new URL("/mcp", c.req.url);
    // behind a TLS-terminating proxy the app sees http; trust its forwarded protocol
    const proto = cfg.trustProxy ? c.req.header("x-forwarded-proto") : undefined;
    if (proto === "https" || proto === "http") url.protocol = `${proto}:`;
    return c.json({
      ...SERVER_INFO,
      mcp: url.toString(),
      tools: ["search_trials", "get_trial", "check_eligibility", "drug_label"],
      chat: Boolean(cfg.gemini),
      source: "https://github.com/jrallis-1/clinical-trials-mcp",
    });
  });

  app.all("/mcp", async (c) => {
    if (c.req.method === "POST") {
      // JSON-RPC batches were removed from MCP (2025-06-18); refusing them keeps one POST = one call
      const body = await c.req.raw
        .clone()
        .json()
        .catch(() => null);
      if (Array.isArray(body)) {
        return c.json(
          { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } },
          400,
        );
      }
      const limit = mcpLimiter.check(ip(c.req.raw.headers));
      if (!limit.ok) return c.json({ error: limit.reason }, 429, { "retry-after": String(limit.retryAfterS) });
    }
    const server = createServer(cfg.http, cfg.openFdaApiKey);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    return transport.handleRequest(c.req.raw);
  });

  app.post("/api/chat", async (c) => {
    if (!cfg.gemini) return c.json({ error: "Chat is not configured on this server." }, 503);
    const body = (await c.req.json().catch(() => ({}))) as { question?: unknown };
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (question.length < 3 || question.length > 600) {
      return c.json({ error: "Ask a question between 3 and 600 characters." }, 400);
    }
    const limit = chatLimiter.check(ip(c.req.raw.headers));
    if (!limit.ok) return c.json({ error: limit.reason }, 429, { "retry-after": String(limit.retryAfterS) });

    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-store");
    c.header("x-accel-buffering", "no"); // nginx: do not buffer the stream
    const gemini = cfg.gemini;
    return stream(c, async (out) => {
      const send = async (e: AgentEvent | { type: "ping" }) => {
        await out.write(`${JSON.stringify(e)}\n`);
      };
      // proxies (Cloudflare caps a request at 100 s without bytes) must see traffic regularly
      const heartbeat = setInterval(() => void send({ type: "ping" }), cfg.heartbeatMs ?? 15_000);
      // stop spending model calls when the visitor closes the page
      const abort = new AbortController();
      out.onAbort(() => abort.abort());
      try {
        const client = await connectedClient(cfg.http, cfg.openFdaApiKey);
        await runAgent({ question, client, gemini, onEvent: send, signal: abort.signal });
        await client.close();
      } catch (err) {
        await send({ type: "error", message: err instanceof Error ? err.message : String(err) });
      } finally {
        clearInterval(heartbeat);
      }
    });
  });

  return app;
}
