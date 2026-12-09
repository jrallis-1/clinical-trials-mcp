/**
 * Remote MCP endpoint (Streamable HTTP) for Cloudflare Workers, built on Hono.
 * Stateless: every request gets a fresh server + transport, so the Worker scales
 * horizontally with no session store. All tools are read-only.
 */
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { createServer, SERVER_INFO } from "./server.js";

export const app = new Hono();

app.use(
  "/mcp",
  cors({
    origin: "*",
    allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowHeaders: ["content-type", "accept", "mcp-session-id", "mcp-protocol-version", "last-event-id"],
    exposeHeaders: ["mcp-session-id"],
  }),
);

app.get("/", (c) =>
  c.json({
    ...SERVER_INFO,
    mcp: new URL("/mcp", c.req.url).toString(),
    tools: ["search_trials", "get_trial", "check_eligibility", "drug_label"],
    source: "https://github.com/jrallis-1/clinical-trials-mcp",
  }),
);

app.get("/health", (c) => c.json({ ok: true }));

app.all("/mcp", async (c) => {
  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(c.req.raw);
});

export default app;
