/**
 * Live smoke test against the real public APIs. Skipped unless LIVE=1.
 * Run: npm run test:live
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";

describe.skipIf(!process.env.LIVE)("live APIs", () => {
  it("search -> check_eligibility -> drug_label", { timeout: 60_000 }, async () => {
    const server = createServer();
    const client = new Client({ name: "live", version: "0" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(b), client.connect(a)]);

    const search = (await client.callTool({
      name: "search_trials",
      arguments: { condition: "asthma", statuses: ["RECRUITING"], pageSize: 3 },
    })) as unknown as { structuredContent: { trials: { nctId: string }[] } };
    const first = search.structuredContent.trials[0];
    expect(first).toBeDefined();

    const check = (await client.callTool({
      name: "check_eligibility",
      arguments: { nctId: first!.nctId, patient: { ageYears: 35, sex: "FEMALE" } },
    })) as { isError?: boolean };
    expect(check.isError).toBeFalsy();

    const label = (await client.callTool({ name: "drug_label", arguments: { name: "albuterol sulfate" } })) as {
      isError?: boolean;
    };
    expect(label.isError).toBeFalsy();
  });
});
