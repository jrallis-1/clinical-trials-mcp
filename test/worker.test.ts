import { describe, expect, it } from "vitest";
import { type AppConfig, configFromEnv, createApp } from "../src/app.js";
import { fakeFetch } from "./helpers.js";

const base = (over: Partial<AppConfig> = {}): AppConfig => ({
  ...configFromEnv({}),
  http: { fetch: fakeFetch(), retries: 0 },
  ...over,
});

const rpc = (app: ReturnType<typeof createApp>, body: unknown, headers: Record<string, string> = {}) =>
  app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });

describe("HTTP app", () => {
  it("serves the UI, health and an index", async () => {
    const app = createApp(base());
    const page = await app.request("/");
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(await page.text()).toContain("clinical-trials");
    expect(await (await app.request("/health")).json()).toEqual({ ok: true });
    const info = (await (await app.request("http://x/info")).json()) as Record<string, unknown>;
    expect(info.mcp).toBe("http://x/mcp");
    expect(info.chat).toBe(false);
  });

  it("answers initialize over streamable HTTP (stateless)", async () => {
    const res = await rpc(createApp(base()), {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("mcp-session-id")).toBeNull();
    const body = (await res.json()) as { result: { serverInfo: { name: string } } };
    expect(body.result.serverInfo.name).toBe("clinical-trials-mcp");
  });

  it("runs a tool call end to end", async () => {
    const res = await rpc(createApp(base()), {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_trial", arguments: { nctId: "NCT04280705" } },
    });
    const body = (await res.json()) as { result: { structuredContent: { nctId: string } } };
    expect(body.result.structuredContent.nctId).toBe("NCT04280705");
  });

  it("rate limits /mcp per client IP behind a trusted proxy", async () => {
    const app = createApp(base({ trustProxy: true, mcpLimits: { perIp: 2, windowMs: 60_000, dailyCap: 100 } }));
    const call = (ip: string) => rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "x-real-ip": ip });
    expect((await call("1.1.1.1")).status).toBe(200);
    expect((await call("1.1.1.1")).status).toBe(200);
    const limited = await call("1.1.1.1");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
    expect((await call("2.2.2.2")).status).toBe(200); // other visitors unaffected
  });

  it("returns 503 for chat when no LLM key is configured", async () => {
    const res = await createApp(base()).request("/api/chat", {
      method: "POST",
      body: JSON.stringify({ question: "hello there" }),
    });
    expect(res.status).toBe(503);
  });
});

describe("HTTP hardening", () => {
  it("rejects JSON-RPC batches so one POST is one rate-limited call", async () => {
    const res = await rpc(createApp(base()), [
      { jsonrpc: "2.0", id: 1, method: "tools/list" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ]);
    expect(res.status).toBe(400);
  });

  it("prefers the proxy's X-Real-IP over a client-sendable CF-Connecting-IP", async () => {
    const app = createApp(base({ trustProxy: true, mcpLimits: { perIp: 1, windowMs: 60_000, dailyCap: 100 } }));
    const call = (spoof: string) =>
      rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "x-real-ip": "5.5.5.5", "cf-connecting-ip": spoof });
    expect((await call("1.1.1.1")).status).toBe(200);
    expect((await call("2.2.2.2")).status).toBe(429); // rotating the spoofable header does not help
  });
});

describe("Workers mode", () => {
  it("reads only cf-connecting-ip, so client-sent X-Real-IP cannot dodge limits", async () => {
    const app = createApp(
      base({
        trustProxy: true,
        ipHeader: "cf-connecting-ip",
        mcpLimits: { perIp: 1, windowMs: 60_000, dailyCap: 100 },
      }),
    );
    const call = (fake: string) =>
      rpc(app, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { "cf-connecting-ip": "9.9.9.9", "x-real-ip": fake });
    expect((await call("1.1.1.1")).status).toBe(200);
    expect((await call("2.2.2.2")).status).toBe(429);
  });
});
