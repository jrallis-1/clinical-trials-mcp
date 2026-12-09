/**
 * Spawns the built stdio server as a real subprocess and walks the typical flow.
 * Run: npm run build && npx tsx scripts/smoke-stdio.ts
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const client = new Client({ name: "smoke", version: "0" });
await client.connect(new StdioClientTransport({ command: process.execPath, args: ["dist/stdio.js"] }));

const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));

const call = async (name: string, args: Record<string, unknown>) => {
  const started = Date.now();
  const r = (await client.callTool({ name, arguments: args })) as { structuredContent?: any; isError?: boolean };
  console.log(`\n${name} (${Date.now() - started} ms)${r.isError ? " ERROR" : ""}`);
  return r.structuredContent;
};

const search = await call("search_trials", {
  condition: "type 2 diabetes",
  intervention: "semaglutide",
  statuses: ["RECRUITING"],
  pageSize: 3,
});
console.log(`  ${search.totalCount} trials; first: ${search.trials[0]?.nctId} ${search.trials[0]?.title}`);

const nctId = search.trials[0]?.nctId;
const check = await call("check_eligibility", { nctId, patient: { ageYears: 58, sex: "MALE" } });
console.log(
  `  verdict: ${check.verdict}; ${check.inclusionCriteria.length} inclusion / ${check.exclusionCriteria.length} exclusion criteria to review`,
);

const label = await call("drug_label", { name: "Ozempic", sections: ["boxed_warning"], maxCharsPerSection: 300 });
console.log(`  ${label.brandNames[0]} (${label.genericNames[0]}), label ${label.effectiveDate}`);
console.log(`  boxed warning: ${label.sections.boxed_warning?.slice(0, 160)}…`);

await client.close();
