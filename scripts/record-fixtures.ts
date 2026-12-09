/**
 * Re-records the API fixtures used by the offline test suite.
 * Run: npx tsx scripts/record-fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { buildSearchUrl } from "../src/clients/ctgov.js";
import { buildLabelSearchUrl, LABEL_SECTIONS } from "../src/clients/openfda.js";

const fixtures: Record<string, string> = {
  "search-diabetes": buildSearchUrl({
    condition: "type 2 diabetes",
    statuses: ["RECRUITING"],
    phases: ["PHASE3"],
    pageSize: 5,
  }),
  "trial-NCT04280705": "https://clinicaltrials.gov/api/v2/studies/NCT04280705",
  "label-ozempic": buildLabelSearchUrl("Ozempic"),
  "label-metformin": buildLabelSearchUrl("metformin hydrochloride"),
};

// Keep fixtures small: only the fields the clients read, long texts shortened.
const LABEL_FIELDS = new Set([...LABEL_SECTIONS, "warnings", "precautions", "set_id", "effective_time"]);
const OPENFDA_FIELDS = ["brand_name", "generic_name", "manufacturer_name"];
const clip = (v: unknown) => (Array.isArray(v) ? v.map((s) => (typeof s === "string" ? s.slice(0, 3000) : s)) : v);

function slim(name: string, data: any): unknown {
  if (name.startsWith("label-")) {
    data.results = data.results.map((r: Record<string, unknown>) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(r)) if (LABEL_FIELDS.has(k)) out[k] = clip(v);
      const ofda = (r.openfda ?? {}) as Record<string, unknown>;
      out.openfda = Object.fromEntries(OPENFDA_FIELDS.filter((k) => k in ofda).map((k) => [k, ofda[k]]));
      return out;
    });
  }
  if (name.startsWith("trial-")) {
    const ps = data.protocolSection;
    if (ps.contactsLocationsModule?.locations)
      ps.contactsLocationsModule.locations = ps.contactsLocationsModule.locations.slice(0, 25);
    delete ps.referencesModule;
    delete data.resultsSection;
    delete data.derivedSection;
    delete data.documentSection;
  }
  return data;
}

for (const [name, url] of Object.entries(fixtures)) {
  const res = await fetch(url, { headers: { "user-agent": "clinical-trials-mcp/0.1" } });
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  writeFileSync(`test/fixtures/${name}.json`, `${JSON.stringify(slim(name, await res.json()), null, 1)}\n`);
  console.log(`recorded ${name}`);
}
