import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { FetchLike } from "../src/clients/http.js";
import { createServer } from "../src/server.js";

export const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Offline stand-in for the two public APIs, backed by recorded fixtures. Records every URL it saw. */
export function fakeFetch(overrides: Record<string, () => Response> = {}): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    for (const [needle, respond] of Object.entries(overrides)) if (url.includes(needle)) return respond();
    if (url.includes("/studies/NCT04280705")) return json(fixture("trial-NCT04280705"));
    if (url.includes("/studies/")) return new Response("NCT number not found", { status: 404 });
    if (url.includes("clinicaltrials.gov/api/v2/studies?")) return json(fixture("search-diabetes"));
    if (url.includes("api.fda.gov") && url.toLowerCase().includes("ozempic")) return json(fixture("label-ozempic"));
    if (url.includes("api.fda.gov") && url.toLowerCase().includes("metformin")) return json(fixture("label-metformin"));
    if (url.includes("api.fda.gov")) return json({ error: { code: "NOT_FOUND" } }, 404);
    throw new Error(`unexpected URL in test: ${url}`);
  };
  return Object.assign(fn, { calls });
}

/** Connects a real MCP client to the server over an in-memory transport. */
export async function connect(fetch: FetchLike = fakeFetch()) {
  const server = createServer({ fetch, retries: 0 });
  const client = new Client({ name: "test-client", version: "0.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return {
    client,
    call: (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }) as Promise<CallToolResult>,
  };
}
