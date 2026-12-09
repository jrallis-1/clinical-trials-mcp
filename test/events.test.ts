import { describe, expect, it } from "vitest";
import { type AppConfig, configFromEnv, createApp } from "../src/app.js";
import type { AppEvent } from "../src/events.js";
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
