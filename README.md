# clinical-trials-mcp

[![CI](https://github.com/jrallis-1/clinical-trials-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/jrallis-1/clinical-trials-mcp/actions/workflows/ci.yml)

An [MCP](https://modelcontextprotocol.io) server that gives AI agents (Claude Code, Claude Desktop, Cursor, any MCP client) access to public clinical research data:

- **ClinicalTrials.gov** (API v2): search studies, read one study, pre-screen a patient profile against its eligibility criteria
- **openFDA drug labels**: FDA prescribing information sections (boxed warning, indications, contraindications, adverse reactions and more)

It runs locally over **stdio**, or as a stateless **Streamable HTTP** endpoint on **Cloudflare Workers** (Hono). There are no API keys and no database. All tools are read-only.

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

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    CC[Claude Code / Desktop]
    AG[Any MCP agent]
  end
  CC -- stdio --> S[stdio.ts]
  AG -- Streamable HTTP --> W[worker.ts<br/>Hono on Cloudflare Workers]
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
  worker.ts            remote transport (Hono + WebStandardStreamableHTTPServerTransport, stateless)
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
npm test            # 37 offline tests: fixtures, in-memory MCP client, HTTP worker
npm run test:live   # smoke test against the real APIs
npm run lint && npm run typecheck
```

- Tests talk to the server through a real MCP `Client` over `InMemoryTransport`, so they exercise schemas, validation and serialization just as an agent would.
- Upstream responses are recorded fixtures (`scripts/record-fixtures.ts`, trimmed to the fields the clients read). CI is deterministic and never calls the network.
- The live smoke test runs on `main` and nightly, so a change in either API shows up within a day without blocking pull requests.
- CI also bundles the Worker (`wrangler deploy --dry-run`).

## Deploy (Cloudflare Workers)

```bash
npx wrangler login
npm run deploy      # -> https://clinical-trials-mcp.<account>.workers.dev/mcp
```

Or add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as repository secrets: the `Deploy` workflow then deploys on every push to `main` that touches `src/`.

## Roadmap

- Rate limiting on the public endpoint (Workers rate-limit binding) and a short response cache (Cache API) for repeated lookups
- `find_trials_near` using study site coordinates (`geoPoint`)
- An MCP prompt template for a "trial matching summary"
- Evals: a small question set scoring whether an agent picks the right tool and cites the right trial (see the companion repo `hybrid-rag-evals`)

## Data sources and terms

- [ClinicalTrials.gov API](https://clinicaltrials.gov/data-api/api), U.S. National Library of Medicine
- [openFDA](https://open.fda.gov/apis/drug/label/), [terms](https://open.fda.gov/terms/). Do not rely on openFDA to make decisions regarding medical care.

MIT licensed.
