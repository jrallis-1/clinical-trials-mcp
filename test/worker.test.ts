import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/worker.js";
import { fakeFetch } from "./helpers.js";

const rpc = (body: unknown) =>
  app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify(body),
  });

describe("HTTP worker", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("serves health and an index", async () => {
    expect(await (await app.request("/health")).json()).toEqual({ ok: true });
    const index = (await (await app.request("http://x/")).json()) as Record<string, unknown>;
    expect(index.mcp).toBe("http://x/mcp");
  });

  it("answers initialize over streamable HTTP (stateless)", async () => {
    const res = await rpc({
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
    vi.stubGlobal("fetch", fakeFetch());
    const res = await rpc({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_trial", arguments: { nctId: "NCT04280705" } },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { result: { structuredContent: { nctId: string } } };
    expect(body.result.structuredContent.nctId).toBe("NCT04280705");
  });
});
