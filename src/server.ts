import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ClinicalTrialsClient } from "./clients/ctgov.js";
import type { HttpOptions } from "./clients/http.js";
import { OpenFdaClient } from "./clients/openfda.js";
import { registerLabelTools } from "./tools/labels.js";
import { registerTrialTools } from "./tools/trials.js";

export const SERVER_INFO = { name: "clinical-trials-mcp", version: "0.1.0" } as const;

const INSTRUCTIONS = `Public clinical research data: ClinicalTrials.gov studies and FDA drug labels.
Typical flow: search_trials -> get_trial -> check_eligibility; drug_label for prescribing information.
Always cite the trial URL or label URL you used. This is research information, not medical advice.`;

/** Builds a server. HTTP options are injectable so tests run against recorded fixtures.
 * `openFdaApiKey` is optional: openFDA without a key allows 1,000 requests per day per IP. */
export function createServer(
  http: HttpOptions = {},
  openFdaApiKey = globalThis.process?.env?.OPENFDA_API_KEY,
): McpServer {
  const server = new McpServer(SERVER_INFO, { instructions: INSTRUCTIONS });
  registerTrialTools(server, new ClinicalTrialsClient(http));
  registerLabelTools(server, new OpenFdaClient(http, openFdaApiKey || undefined));
  return server;
}
