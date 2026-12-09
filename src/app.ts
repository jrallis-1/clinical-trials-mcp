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
import { type EventSink, requestMeta, safeSink } from "./events.js";
import { clientIp, type LimitConfig, RateLimiter } from "./ratelimit.js";
import { createServer, SERVER_INFO } from "./server.js";
import { type TurnstileConfig, verifyTurnstile } from "./turnstile.js";
import { PAGE } from "./ui.js";

export interface AppConfig {
  gemini?: GeminiConfig;
  chatLimits: LimitConfig;
  mcpLimits: LimitConfig;
  trustProxy: boolean;
  /** Read the client IP from this one header only (Workers: cf-connecting-ip, set by Cloudflare). */
  ipHeader?: string;
  openFdaApiKey?: string;
  /** Usage analytics; omitted = nothing recorded (e.g. on Workers). */
  events?: EventSink;
  /** Human check on /api/chat; omitted = off. */
  turnstile?: TurnstileConfig;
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
    turnstile:
      env.TURNSTILE_SITEKEY && env.TURNSTILE_SECRET
        ? { siteKey: env.TURNSTILE_SITEKEY, secret: env.TURNSTILE_SECRET }
        : undefined,
  };
}

async function connectedClient(http?: HttpOptions, openFdaApiKey?: string): Promise<Client> {
  const server = createServer(http, openFdaApiKey);
  const client = new Client({ name: "demo-agent", version: SERVER_INFO.version });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return client;
}

/** A JSON-RPC reply counts as ok only without an error and without a tool-level isError. */
async function rpcOk(res: Response): Promise<boolean> {
  if (!res.ok) return false;
  const body = (await res
    .clone()
    .json()
    .catch(() => null)) as { error?: unknown; result?: { isError?: boolean } } | null;
  return Boolean(body) && !body?.error && body?.result?.isError !== true;
}

export function createApp(cfg: AppConfig): Hono {
  const app = new Hono();
  const chatLimiter = new RateLimiter(cfg.chatLimits);
  const mcpLimiter = new RateLimiter(cfg.mcpLimits);
  const events = safeSink(cfg.events);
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
        scriptSrc: ["'self'", "'unsafe-inline'", "https://challenges.cloudflare.com"],
        frameSrc: ["https://challenges.cloudflare.com"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
      },
      crossOriginResourcePolicy: false, // /mcp is meant to be called from other origins
    }),
  );

  app.get("/", (c) => {
    events.record({ action: "page", ...requestMeta(c.req.raw.headers, ip(c.req.raw.headers)) });
    return c.html(PAGE.replace("__TS_KEY__", cfg.turnstile?.siteKey ?? ""));
  });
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
    let rpc: { method?: string; params?: Record<string, any> } | null = null;
    if (c.req.method === "POST") {
      // JSON-RPC batches were removed from MCP (2025-06-18); refusing them keeps one POST = one call
      const body = await c.req.raw
        .clone()
        .json()
        .catch(() => null);
      rpc = body && typeof body === "object" && !Array.isArray(body) ? body : null;
      if (Array.isArray(body)) {
        return c.json(
          { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } },
          400,
        );
      }
      const limit = mcpLimiter.check(ip(c.req.raw.headers));
      if (!limit.ok) return c.json({ error: limit.reason }, 429, { "retry-after": String(limit.retryAfterS) });
    }
    // record who connects (client name on initialize) and which tools external agents call
    const started = Date.now();
    const server = createServer(cfg.http, cfg.openFdaApiKey);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    await server.connect(transport);
    const res = await transport.handleRequest(c.req.raw);
    if (rpc?.method === "initialize" || rpc?.method === "tools/call") {
      events.record({
        action: rpc.method === "initialize" ? "mcp_initialize" : "mcp_tool",
        detail:
          rpc.method === "initialize"
            ? { client: rpc.params?.clientInfo, protocol: rpc.params?.protocolVersion }
            : { tool: rpc.params?.name, args: rpc.params?.arguments },
        ms: Date.now() - started,
        ok: await rpcOk(res),
        ...requestMeta(c.req.raw.headers, ip(c.req.raw.headers)),
      });
    }
    return res;
  });

  app.post("/api/chat", async (c) => {
    if (!cfg.gemini) return c.json({ error: "Chat is not configured on this server." }, 503);
    const body = (await c.req.json().catch(() => ({}))) as { question?: unknown };
    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (question.length < 3 || question.length > 600) {
      return c.json({ error: "Ask a question between 3 and 600 characters." }, 400);
    }
    if (cfg.turnstile) {
      const human = await verifyTurnstile(cfg.turnstile, c.req.header("cf-turnstile-response"), ip(c.req.raw.headers));
      if (!human) return c.json({ error: "Security check not passed yet. Wait a moment and ask again." }, 403);
    }
    const limit = chatLimiter.check(ip(c.req.raw.headers));
    if (!limit.ok) return c.json({ error: limit.reason }, 429, { "retry-after": String(limit.retryAfterS) });

    c.header("content-type", "application/x-ndjson; charset=utf-8");
    c.header("cache-control", "no-store");
    c.header("x-accel-buffering", "no"); // nginx: do not buffer the stream
    const gemini = cfg.gemini;
    return stream(c, async (out) => {
      const started = Date.now();
      const tools: string[] = [];
      let outcome: { ok: boolean; steps?: number; tokens?: number; error?: string } = { ok: false };
      const send = async (e: AgentEvent | { type: "ping" }) => {
        if (e.type === "tool_call") tools.push(e.name);
        if (e.type === "answer") outcome = { ok: true, steps: e.steps, tokens: e.tokens };
        if (e.type === "error") outcome = { ok: false, error: e.message.slice(0, 200) };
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
        events.record({
          action: "chat",
          question,
          detail: { tools, ...outcome, aborted: abort.signal.aborted },
          ms: Date.now() - started,
          ok: outcome.ok,
          ...requestMeta(c.req.raw.headers, ip(c.req.raw.headers)),
        });
      }
    });
  });

  return app;
}
