import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { type ClinicalTrialsClient, PHASES, STUDY_STATUSES } from "../clients/ctgov.js";
import { prescreen } from "../domain/eligibility.js";
import { READ_ONLY, run } from "./result.js";

const nctId = z
  .string()
  .regex(/^NCT\d{8}$/i, "Expected an NCT id like NCT04280705")
  .transform((s) => s.toUpperCase());

const trialSummary = z.object({
  nctId: z.string(),
  title: z.string(),
  status: z.string(),
  phases: z.array(z.string()),
  conditions: z.array(z.string()),
  interventions: z.array(z.string()),
  sponsor: z.string().optional(),
  enrollment: z.number().optional(),
  countries: z.array(z.string()),
  url: z.string(),
});

export function registerTrialTools(server: McpServer, ctgov: ClinicalTrialsClient): void {
  server.registerTool(
    "search_trials",
    {
      title: "Search clinical trials",
      description:
        "Search ClinicalTrials.gov. Give at least one of condition, intervention or term. " +
        "Returns compact trial summaries; call get_trial for full details of one study.",
      inputSchema: {
        condition: z.string().min(2).optional().describe("Disease or condition, e.g. 'type 2 diabetes'"),
        intervention: z.string().min(2).optional().describe("Drug, device or procedure, e.g. 'semaglutide'"),
        term: z.string().min(2).optional().describe("Free-text search across the record"),
        location: z.string().min(2).optional().describe("City, state or country, e.g. 'Greece'"),
        statuses: z.array(z.enum(STUDY_STATUSES)).optional().describe("Defaults to all statuses"),
        phases: z.array(z.enum(PHASES)).optional(),
        pageSize: z.number().int().min(1).max(20).default(10),
        pageToken: z.string().optional().describe("nextPageToken from a previous call"),
      },
      outputSchema: {
        totalCount: z.number(),
        trials: z.array(trialSummary),
        nextPageToken: z.string().optional(),
      },
      annotations: READ_ONLY,
    },
    (args) =>
      run(async () => {
        if (!args.condition && !args.intervention && !args.term) {
          throw new Error("Give at least one of: condition, intervention, term.");
        }
        return ctgov.search(args);
      }),
  );

  server.registerTool(
    "get_trial",
    {
      title: "Get trial details",
      description:
        "Full details of one ClinicalTrials.gov study: summary, design, interventions, primary outcomes, " +
        "eligibility criteria and where it runs.",
      inputSchema: { nctId },
      outputSchema: {
        ...trialSummary.shape,
        officialTitle: z.string().optional(),
        studyType: z.string().optional(),
        briefSummary: z.string().optional(),
        startDate: z.string().optional(),
        primaryCompletionDate: z.string().optional(),
        lastUpdated: z.string().optional(),
        interventionDetails: z.array(z.object({ type: z.string().optional(), name: z.string() })),
        primaryOutcomes: z.array(z.string()),
        eligibility: z.object({
          sex: z.string().optional(),
          minimumAge: z.string().optional(),
          maximumAge: z.string().optional(),
          healthyVolunteers: z.boolean().optional(),
          criteria: z.string().optional(),
        }),
        locationCount: z.number(),
      },
      annotations: READ_ONLY,
    },
    ({ nctId }) =>
      run(async () => {
        const trial = await ctgov.get(nctId);
        return {
          ...trial,
          eligibility: {
            ...trial.eligibility,
            criteria:
              trial.eligibility.criteria && trial.eligibility.criteria.length > 4000
                ? `${trial.eligibility.criteria.slice(0, 4000)}… [truncated: use check_eligibility for the full lists]`
                : trial.eligibility.criteria,
          },
        };
      }),
  );

  server.registerTool(
    "check_eligibility",
    {
      title: "Pre-screen a patient for a trial",
      description:
        "Deterministic pre-screen of a patient profile against one trial's structured criteria " +
        "(age, sex, healthy volunteers). Returns pass/fail per check plus the free-text inclusion and " +
        "exclusion criteria as lists to review. Never a final eligibility decision. Do not send names or " +
        "other identifiers: only age, sex and whether the person is a healthy volunteer.",
      inputSchema: {
        nctId,
        patient: z.object({
          ageYears: z.number().min(0).max(120),
          sex: z.enum(["FEMALE", "MALE"]),
          healthyVolunteer: z.boolean().optional(),
        }),
      },
      outputSchema: {
        nctId: z.string(),
        title: z.string(),
        status: z.string(),
        verdict: z.enum(["not_eligible", "possibly_eligible"]),
        checks: z.array(
          z.object({
            criterion: z.string(),
            result: z.enum(["pass", "fail", "unknown"]),
            detail: z.string(),
          }),
        ),
        inclusionCriteria: z.array(z.string()),
        exclusionCriteria: z.array(z.string()),
        note: z.string(),
      },
      annotations: READ_ONLY,
    },
    ({ nctId, patient }) =>
      run(async () => {
        const trial = await ctgov.get(nctId);
        return {
          nctId: trial.nctId,
          title: trial.title,
          status: trial.status,
          ...prescreen(trial.eligibility, patient),
        };
      }),
  );
}
