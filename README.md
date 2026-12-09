# clinical-trials-mcp

[![CI](https://github.com/jrallis-1/clinical-trials-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/jrallis-1/clinical-trials-mcp/actions/workflows/ci.yml)

An [MCP](https://modelcontextprotocol.io) server that gives AI agents (Claude Code, Claude Desktop, Cursor, any MCP client) access to public clinical research data:

- **ClinicalTrials.gov** (API v2): search studies, read one study, pre-screen a patient profile against its eligibility criteria
- **openFDA drug labels**: FDA prescribing information sections (boxed warning, indications, contraindications, adverse reactions and more)

It runs locally over **stdio**, or as a stateless **Streamable HTTP** endpoint (Hono) on Node/Docker or Cloudflare Workers. The tools need no API keys and no database, and all of them are read-only.

**Live demo: https://trials.pandorapc.gr** (the page, plus the MCP endpoint at `/mcp`):

- **Ask:** a Gemini agent answers your question by calling this server's tools _over MCP_. Each step shows live: tool, arguments, result, latency.
- **Tools:** call any tool yourself and see the raw JSON-RPC request and response.
- **Connect:** copy-paste config for Claude Code, Claude Desktop and Cursor.

> Research information, not medical advice. Eligibility results are a pre-screen; the study team makes the final decision.

## Tools

| Tool                | What it does                                                                                                                   | Example                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `search_trials`     | Search by condition, intervention, free text and location. Filter by status and phase. Paginated                               | _recruiting phase 3 trials for type 2 diabetes in Greece_ |
| `get_trial`         | Full record of one study: design, interventions, primary outcomes, eligibility, sites                                          | `NCT04280705`                                             |
| `check_eligibility` | Deterministic pass/fail on age, sex and healthy volunteers, plus the free-text inclusion/exclusion criteria as lists to review | _58-year-old man vs NCT07059377_                          |
| `drug_label`        | Selected FDA label sections for a brand or generic name. Picks the best match and lists the alternatives                       | _Ozempic, boxed warning_                                  |

Every tool declares an `outputSchema` and returns `structuredContent` plus a JSON text block. Annotations mark all tools `readOnlyHint` / `openWorldHint`.

## Quick start

```bash
git clone https://github.com/jrallis-1/clinical-trials-mcp && cd clinical-trials-mcp
npm install && npm run build

# Claude Code
claude mcp add clinical-trials -- node /absolute/path/to/clinical-trials-mcp/dist/stdio.js
```

Claude Desktop / Cursor (`mcpServers` config):

```json
{
  "mcpServers": {
    "clinical-trials": { "command": "node", "args": ["/absolute/path/to/clinical-trials-mcp/dist/stdio.js"] }
  }
}
```

Remote (once deployed): `claude mcp add --transport http clinical-trials https://<your-worker>.workers.dev/mcp`

Then ask, for example:

> Find recruiting semaglutide trials for type 2 diabetes. For the first one, would a 58-year-old man pass the basic criteria? What does the Ozempic label say in its boxed warning?

Run the demo page locally (the Ask tab needs `GEMINI_API_KEY` in `.env`; the Tools tab works without it):

```bash
cp .env.example .env && npm run dev:web     # http://127.0.0.1:8787
```

Try it without an LLM:

```bash
npm run inspect                        # MCP Inspector UI
npx tsx scripts/smoke-stdio.ts         # spawns the server and walks search -> eligibility -> label
```

Sample output (live APIs):

```
tools: search_trials, get_trial, check_eligibility, drug_label
search_trials (406 ms)       56 trials; first: NCT07059377 Semaglutide for Smoking Cessation in Patients With Diabetes
check_eligibility (193 ms)   verdict: possibly_eligible; 6 inclusion / 16 exclusion criteria to review
drug_label (1587 ms)         Ozempic (SEMAGLUTIDE), label 2026-07-30
```

## The demo agent

`src/agent.ts` is a small tool-using agent, about 150 lines, with no framework:

- **It is an MCP client.** It discovers tools with `tools/list` and runs them with `tools/call`, so it works unchanged against any MCP server. Each tool's JSON Schema goes to Gemini as-is (`parametersJsonSchema`); there is no hand-maintained schema adapter.
- **Steps are bounded.** There are at most 6 tool rounds. On the last round tools are withheld, so the model must answer with what it has instead of looping.
- **Tool errors go back to the model as data** ("not found, check the id") and the agent keeps going.
- **The model's turn is replayed verbatim,** so Gemini's thought signatures survive multi-step tool use.
- **Steps stream to the browser as NDJSON.** A 15 s heartbeat keeps proxies with request time limits (Cloudflare: 100 s) from cutting the stream.

**Protecting a public demo:** the LLM bill is what needs protecting. `/api/chat` allows 20 questions per IP per hour and 300 per day in total; `/mcp` allows 60 calls per IP per minute. Behind a proxy (`TRUST_PROXY=1`), the client IP comes from the proxy's headers. Limits live in memory, which suits a single instance; more instances would need Redis or proxy rules. Headers set by our own proxy (`X-Real-IP`, `X-Forwarded-For`) are trusted ahead of `CF-Connecting-IP`, which a client could send directly, and JSON-RPC batches are refused so one POST is one call. The agent stops calling the model when the visitor disconnects, and its first round must use a tool, so answers start from data. All limits are environment variables (see `.env.example`).

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    CC[Claude Code / Desktop]
    AG[Any MCP agent]
  end
  CC -- stdio --> S[stdio.ts]
  AG -- Streamable HTTP --> W[app.ts on Hono<br/>Node / Docker or Workers]
  UI[Demo page] -- /api/chat --> AGT[agent.ts<br/>Gemini + MCP client] -- MCP --> F
  S --> F[createServer&#40;&#41;<br/>4 tools, zod in/out schemas]
  W --> F
  F --> T1[ctgov client] --> CT[(ClinicalTrials.gov API v2)]
  F --> T2[openFDA client] --> FDA[(openFDA drug/label)]
  F --> E[eligibility.ts<br/>deterministic pre-screen]
```

```
src/
  server.ts            createServer(): one server definition, injected HTTP for tests
  stdio.ts             local transport
  app.ts               HTTP app: UI, /mcp (stateless Streamable HTTP), /api/chat, limits
  agent.ts             Gemini tool-use loop over an MCP client
  ratelimit.ts         per-IP sliding window + daily cap
  ui.ts                the demo page (plain HTML/JS, no build step)
  http.ts / worker.ts  Node and Cloudflare Workers entry points
  clients/             thin API clients that map verbose upstream JSON to small shapes
  domain/eligibility.ts  pure functions: age parsing, criteria splitting, pre-screen
  tools/               tool registration, schemas, error-to-result mapping
test/                  offline suite on recorded fixtures + opt-in live smoke test
```

## Design decisions

- **Code decides what can be decided; the model reasons over the rest.** Age, sex and healthy-volunteer checks are deterministic and unit-tested. The free-text criteria go back as structured lists for the model or a clinician to read. The tool never says "eligible", only `possibly_eligible` or `not_eligible`.
- **Small, model-friendly payloads.** ClinicalTrials.gov records can run to hundreds of KB. Search asks the API for only the fields it shows, and long texts are truncated with an explicit `[truncated]` marker, so the agent's context goes on content rather than boilerplate.
- **Errors are tool results, not crashes.** Not-found, bad input and upstream outages come back as `isError` results with a next step the model can take ("check the id", "try again shortly"). Input is validated before any network call.
- **Best-match label selection.** openFDA returns many labels per name (generics, combinations, repackagers). The best match is an exact brand or generic name, then a single-ingredient product, then the newest label. The others are listed so the agent can say which label it used.
- **Stateless remote server.** Each HTTP request builds a fresh server and transport, so there is no session store and the Worker scales with no shared state. That works because every tool is read-only and idempotent.
- **Minimal data in, none stored.** `check_eligibility` accepts only age, sex and a healthy-volunteer flag, and the tool description tells the model not to send identifiers. Nothing is logged or persisted.

## Testing

```bash
npm test            # 46 offline tests: tools, agent loop (scripted Gemini), HTTP app, rate limits
npm run test:live   # smoke test against the real APIs
npm run lint && npm run typecheck
```

- Tests talk to the server through a real MCP `Client` over `InMemoryTransport`, so they exercise schemas, validation and serialization just as an agent would.
- Upstream responses are recorded fixtures (`scripts/record-fixtures.ts`, trimmed to the fields the clients read). CI is deterministic and never calls the network.
- The live smoke test runs on `main` and nightly, so a change in either API shows up within a day without blocking pull requests.
- CI also bundles the Worker (`wrangler deploy --dry-run`).

## Deploy

**Docker (any VPS):**

```bash
docker build -t clinical-trials-mcp .
docker run -p 8787:8787 --env-file .env clinical-trials-mcp     # UI on :8787, MCP on :8787/mcp
```

The live demo runs this way on a VPS behind nginx and Cloudflare, with `TRUST_PROXY=1`.

**Cloudflare Workers:**

On Workers the in-memory rate limiter is per isolate, so its limits are approximate. For a public Workers deploy, add Cloudflare's rate-limiting binding or WAF rules.

```bash
npx wrangler login
npx wrangler secret put GEMINI_API_KEY      # optional: enables the Ask tab
npm run deploy      # -> https://clinical-trials-mcp.<account>.workers.dev
```

Or add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets: the `Deploy` workflow then deploys on every push to `main` that touches `src/`.

## Roadmap

- A short response cache for repeated lookups
- `find_trials_near` using study site coordinates (`geoPoint`)
- An MCP prompt template for a "trial matching summary"
- Evals: a small question set scoring whether an agent picks the right tool and cites the right trial (see the companion repo `hybrid-rag-evals`)

## Data sources and terms

- [ClinicalTrials.gov API](https://clinicaltrials.gov/data-api/api), U.S. National Library of Medicine
- [openFDA](https://open.fda.gov/apis/drug/label/), [terms](https://open.fda.gov/terms/). Do not rely on openFDA to make decisions regarding medical care.

MIT licensed.
