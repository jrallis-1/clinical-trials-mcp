import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { DEFAULT_SECTIONS, LABEL_SECTIONS, type OpenFdaClient } from "../clients/openfda.js";
import { READ_ONLY, run } from "./result.js";

export function registerLabelTools(server: McpServer, openfda: OpenFdaClient): void {
  server.registerTool(
    "drug_label",
    {
      title: "FDA drug label sections",
      description:
        "Look up the FDA prescribing information (openFDA / DailyMed) for a drug by brand or generic name " +
        "and return selected label sections. Picks the best match (exact name, single ingredient, newest label) " +
        "and lists other matching labels.",
      inputSchema: {
        name: z.string().min(2).describe("Brand or generic name, e.g. 'Ozempic' or 'metformin hydrochloride'"),
        sections: z
          .array(z.enum(LABEL_SECTIONS))
          .min(1)
          .optional()
          .describe(`Defaults to ${DEFAULT_SECTIONS.join(", ")}`),
        maxCharsPerSection: z.number().int().min(200).max(8000).default(2000),
      },
      outputSchema: {
        brandNames: z.array(z.string()),
        genericNames: z.array(z.string()),
        manufacturer: z.string().optional(),
        setId: z.string().optional(),
        effectiveDate: z.string().optional(),
        sections: z.record(z.string(), z.string()),
        missingSections: z.array(z.string()),
        url: z.string().optional(),
        otherMatches: z.array(
          z.object({
            brand: z.string(),
            generic: z.string(),
            manufacturer: z.string().optional(),
            setId: z.string().optional(),
          }),
        ),
        totalMatches: z.number(),
      },
      annotations: READ_ONLY,
    },
    ({ name, sections, maxCharsPerSection }) =>
      run(() => openfda.label(name, sections ?? DEFAULT_SECTIONS, maxCharsPerSection)),
  );
}
