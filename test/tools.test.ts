import { describe, expect, it } from "vitest";
import { buildSearchUrl } from "../src/clients/ctgov.js";
import { buildLabelSearchUrl } from "../src/clients/openfda.js";
import { connect, fakeFetch } from "./helpers.js";

type Data = Record<string, any>;
const data = (r: { structuredContent?: unknown }) => r.structuredContent as Data;

describe("tool catalogue", () => {
  it("exposes four read-only tools with output schemas", async () => {
    const { client } = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["check_eligibility", "drug_label", "get_trial", "search_trials"]);
    for (const tool of tools) {
      expect(tool.annotations?.readOnlyHint).toBe(true);
      expect(tool.outputSchema).toBeDefined();
      expect(tool.description?.length).toBeGreaterThan(40);
    }
  });
});

describe("search_trials", () => {
  it("returns compact summaries", async () => {
    const { call } = await connect();
    const r = await call("search_trials", {
      condition: "type 2 diabetes",
      statuses: ["RECRUITING"],
      phases: ["PHASE3"],
    });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.totalCount).toBeGreaterThan(0);
    expect(d.trials.length).toBe(5);
    for (const t of d.trials) {
      expect(t.nctId).toMatch(/^NCT\d{8}$/);
      expect(t.url).toBe(`https://clinicaltrials.gov/study/${t.nctId}`);
      expect(t.status).toBe("RECRUITING");
    }
  });

  it("maps filters onto the API query", () => {
    const url = new URL(
      buildSearchUrl({
        condition: "asthma",
        location: "Greece",
        statuses: ["RECRUITING"],
        phases: ["PHASE2", "PHASE3"],
      }),
    );
    expect(url.searchParams.get("query.cond")).toBe("asthma");
    expect(url.searchParams.get("query.locn")).toBe("Greece");
    expect(url.searchParams.get("filter.overallStatus")).toBe("RECRUITING");
    expect(url.searchParams.get("filter.advanced")).toBe("AREA[Phase](PHASE2 OR PHASE3)");
    expect(url.searchParams.get("pageSize")).toBe("10");
  });

  it("asks for a query instead of calling the API with nothing", async () => {
    const fetch = fakeFetch();
    const { call } = await connect(fetch);
    const r = await call("search_trials", { location: "Greece" });
    expect(r.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  it("reports upstream outages as a tool error, not a crash", async () => {
    const { call } = await connect(fakeFetch({ "clinicaltrials.gov": () => new Response("down", { status: 503 }) }));
    const r = await call("search_trials", { condition: "asthma" });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain("unavailable");
  });
});

describe("get_trial", () => {
  it("returns details with eligibility", async () => {
    const { call } = await connect();
    const r = await call("get_trial", { nctId: "nct04280705" });
    expect(r.isError).toBeFalsy();
    const d = data(r);
    expect(d.nctId).toBe("NCT04280705");
    expect(d.phases).toContain("PHASE3");
    expect(d.eligibility.minimumAge).toBe("18 Years");
    expect(d.eligibility.criteria).toContain("Inclusion Criteria");
    expect(d.locationCount).toBeGreaterThan(0);
  });

  it("rejects malformed ids before calling the API", async () => {
    const fetch = fakeFetch();
    const { call } = await connect(fetch);
    const r = await call("get_trial", { nctId: "12345" });
    expect(r.isError).toBe(true);
    expect(fetch.calls).toHaveLength(0);
  });

  it("returns a helpful error for unknown trials", async () => {
    const { call } = await connect();
    const r = await call("get_trial", { nctId: "NCT99999999" });
    expect(r.isError).toBe(true);
    expect(JSON.stringify(r.content)).toContain("nothing found");
  });
});

describe("check_eligibility", () => {
  it("pre-screens an adult as possibly eligible and lists criteria", async () => {
    const { call } = await connect();
    const d = data(await call("check_eligibility", { nctId: "NCT04280705", patient: { ageYears: 54, sex: "FEMALE" } }));
    expect(d.verdict).toBe("possibly_eligible");
    expect(d.inclusionCriteria.length).toBeGreaterThan(3);
    expect(d.note).toMatch(/study team/);
  });

  it("rules out a minor on the structured age check", async () => {
    const { call } = await connect();
    const d = data(await call("check_eligibility", { nctId: "NCT04280705", patient: { ageYears: 12, sex: "MALE" } }));
    expect(d.verdict).toBe("not_eligible");
    expect(d.checks.find((c: Data) => c.criterion === "minimum_age").result).toBe("fail");
  });
});

describe("drug_label", () => {
  it("picks the newest exact brand match", async () => {
    const { call } = await connect();
    const d = data(await call("drug_label", { name: "Ozempic" }));
    expect(d.brandNames).toEqual(["Ozempic"]);
    expect(d.genericNames).toEqual(["SEMAGLUTIDE"]);
    expect(d.effectiveDate).toBe("2026-07-30");
    expect(d.sections.boxed_warning).toMatch(/thyroid/i);
    expect(d.url).toContain("dailymed.nlm.nih.gov");
    expect(d.otherMatches.length).toBe(3);
  });

  it("prefers the single-ingredient product over combinations", async () => {
    const { call } = await connect();
    const d = data(await call("drug_label", { name: "metformin hydrochloride", sections: ["indications_and_usage"] }));
    expect(d.genericNames).toEqual(["METFORMIN HYDROCHLORIDE"]);
    expect(d.effectiveDate).toBe("2026-11-09");
    expect(Object.keys(d.sections)).toEqual(["indications_and_usage"]);
  });

  it("truncates long sections", async () => {
    const { call } = await connect();
    const d = data(
      await call("drug_label", { name: "Ozempic", sections: ["adverse_reactions"], maxCharsPerSection: 200 }),
    );
    expect(d.sections.adverse_reactions.length).toBeLessThan(230);
    expect(d.sections.adverse_reactions).toContain("[truncated]");
  });

  it("builds an OR query over brand and generic names", () => {
    const url = buildLabelSearchUrl('Oze"mpic');
    expect(decodeURIComponent(url)).toContain('openfda.generic_name:"Ozempic"+openfda.brand_name:"Ozempic"');
  });

  it("returns a tool error when nothing matches", async () => {
    const { call } = await connect();
    const r = await call("drug_label", { name: "notadrugxyz" });
    expect(r.isError).toBe(true);
  });
});
