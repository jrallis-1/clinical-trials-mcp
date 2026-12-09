import { describe, expect, it } from "vitest";
import { type AppConfig, configFromEnv, createApp } from "../src/app.js";
import { type AppEvent, requestMeta, safeSink } from "../src/events.js";
import { fakeFetch } from "./helpers.js";

const make = (events: AppEvent[] | "throw") => {
  const cfg: AppConfig = {
    ...configFromEnv({}),
    trustProxy: true,
    http: { fetch: fakeFetch(), retries: 0 },
    events: {
      record(e) {
        if (events === "throw") throw new Error("db down");
        events.push(e);
      },
    },
  };
  return createApp(cfg);
};
const headers = {
  "x-real-ip": "203.0.113.7",
  "cf-ipcountry": "GB",
  referer: "https://www.linkedin.com/",
  "user-agent": "test",
};
const rpc = (app: ReturnType<typeof createApp>, body: unknown) =>
  app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });

describe("usage events", () => {
  it("records page views with visitor metadata", async () => {
    const events: AppEvent[] = [];
    await make(events).request("/", { headers });
    expect(events).toEqual([
      expect.objectContaining({
        action: "page",
        ip: "203.0.113.7",
        country: "GB",
        referrer: "https://www.linkedin.com/",
      }),
    ]);
  });

  it("records which client connected over MCP and which tools it called", async () => {
    const events: AppEvent[] = [];
    const app = make(events);
    await rpc(app, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } },
    });
    await rpc(app, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_trial", arguments: { nctId: "NCT04280705" } },
    });
    await rpc(app, { jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect(events.map((e) => e.action)).toEqual(["mcp_initialize", "mcp_tool"]);
    expect(events[0]!.detail).toMatchObject({ client: { name: "claude-code" } });
    expect(events[1]!.detail).toMatchObject({ tool: "get_trial", args: { nctId: "NCT04280705" } });
    expect(events[1]!.ok).toBe(true);
  });

  it("a failing analytics store never breaks a request", async () => {
    const res = await make("throw").request("/", { headers });
    expect(res.status).toBe(200);
  });
});

describe("event bounds", () => {
  const collect = (opts = {}) => {
    const rows: AppEvent[] = [];
    let t = 1_000_000;
    const sink = safeSink({ record: (e) => void rows.push(e) }, { now: () => t, ...opts });
    return { rows, sink, tick: (ms: number) => (t += ms) };
  };

  it("rejects junk in ip and country headers", () => {
    const meta = requestMeta(new Headers({ "x-real-ip": "1.2.3.4; whois", "cf-ipcountry": "<b>" }));
    expect(meta.ip).toBeUndefined();
    expect(meta.country).toBeUndefined();
    expect(requestMeta(new Headers({ "cf-ipcountry": "gb" }), "2001:db8::1")).toMatchObject({
      ip: "2001:db8::1",
      country: "GB",
    });
  });

  it("counts a page view once per IP per window and caps events per second", () => {
    const { rows, sink, tick } = collect();
    for (let i = 0; i < 5; i++) sink.record({ action: "page", ip: "203.0.113.7" });
    expect(rows).toHaveLength(1);
    tick(31 * 60_000);
    sink.record({ action: "page", ip: "203.0.113.7" });
    expect(rows).toHaveLength(2);
    tick(1000);
    for (let i = 0; i < 50; i++) sink.record({ action: "chat", question: `q${i}` });
    expect(rows).toHaveLength(2 + 20);
  });

  it("truncates oversized details", () => {
    const { rows, sink } = collect();
    sink.record({ action: "mcp_tool", detail: { tool: "x", args: { blob: "a".repeat(900_000) } } });
    expect(JSON.stringify(rows[0]!.detail).length).toBeLessThan(2100);
    expect(rows[0]!.detail).toHaveProperty("truncated");
  });

  it("a call to an unknown tool is not recorded as ok", async () => {
    const events: AppEvent[] = [];
    await rpc(make(events), { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "nope", arguments: {} } });
    expect(events[0]).toMatchObject({ action: "mcp_tool", ok: false });
  });
});
