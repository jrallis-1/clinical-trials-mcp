/**
 * openFDA drug label client (Structured Product Labeling).
 * Docs: https://open.fda.gov/apis/drug/label/
 */
import { getJson, type HttpOptions } from "./http.js";

const BASE = "https://api.fda.gov/drug/label.json";
const SOURCE = "openFDA";

export const LABEL_SECTIONS = [
  "boxed_warning",
  "indications_and_usage",
  "dosage_and_administration",
  "contraindications",
  "warnings_and_cautions",
  "adverse_reactions",
  "drug_interactions",
  "use_in_specific_populations",
  "pregnancy",
  "pediatric_use",
  "geriatric_use",
  "mechanism_of_action",
  "overdosage",
] as const;
export type LabelSection = (typeof LABEL_SECTIONS)[number];

export const DEFAULT_SECTIONS: LabelSection[] = [
  "boxed_warning",
  "indications_and_usage",
  "contraindications",
  "warnings_and_cautions",
  "adverse_reactions",
];

/** Older (non-PLR) labels use different field names for the same content. */
const FALLBACK_FIELDS: Partial<Record<LabelSection, string[]>> = {
  warnings_and_cautions: ["warnings", "precautions"],
};

export interface RawLabel {
  set_id?: string;
  effective_time?: string;
  openfda?: { brand_name?: string[]; generic_name?: string[]; manufacturer_name?: string[] };
  [field: string]: unknown;
}

interface RawLabelResponse {
  meta?: { results?: { total?: number } };
  results?: RawLabel[];
}

export interface DrugLabel {
  brandNames: string[];
  genericNames: string[];
  manufacturer?: string;
  setId?: string;
  effectiveDate?: string;
  sections: Partial<Record<LabelSection, string>>;
  missingSections: LabelSection[];
  url?: string;
  otherMatches: { brand: string; generic: string; manufacturer?: string; setId?: string }[];
  totalMatches: number;
}

export function buildLabelSearchUrl(name: string, limit = 25, apiKey?: string): string {
  // openFDA treats `+` between clauses as OR; phrases are quoted.
  const phrase = `"${name.replace(/"/g, "")}"`;
  const clauses = [`openfda.generic_name:${phrase}`, `openfda.brand_name:${phrase}`].map(encodeURIComponent);
  const key = apiKey ? `&api_key=${encodeURIComponent(apiKey)}` : "";
  return `${BASE}?search=${clauses.join("+")}&limit=${limit}${key}`;
}

/**
 * Choose the label that best matches what the user typed:
 * exact brand/generic match > single-ingredient partial match > combination product;
 * ties go to the most recently updated label.
 */
export function scoreLabel(label: RawLabel, name: string): number {
  const n = name.trim().toLowerCase();
  const generics = (label.openfda?.generic_name ?? []).map((g) => g.toLowerCase());
  const brands = (label.openfda?.brand_name ?? []).map((b) => b.toLowerCase());
  if (generics.includes(n) || brands.includes(n)) return 100;
  const ingredients = Math.max(1, ...generics.map((g) => g.split(/\s+and\s+|,\s*/).length));
  return 50 - 10 * ingredients;
}

export function pickBestLabel(labels: RawLabel[], name: string): RawLabel | undefined {
  return [...labels].sort(
    (a, b) =>
      scoreLabel(b, name) - scoreLabel(a, name) || (b.effective_time ?? "").localeCompare(a.effective_time ?? ""),
  )[0];
}

function readSection(label: RawLabel, section: LabelSection): string | undefined {
  for (const field of [section, ...(FALLBACK_FIELDS[section] ?? [])]) {
    const value = label[field];
    if (Array.isArray(value) && typeof value[0] === "string" && value[0].trim()) {
      return value.join("\n").replace(/\s+/g, " ").trim();
    }
  }
  return undefined;
}

const formatDate = (yyyymmdd?: string) =>
  yyyymmdd && /^\d{8}$/.test(yyyymmdd)
    ? `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6)}`
    : yyyymmdd;

export class OpenFdaClient {
  constructor(
    private readonly http: HttpOptions = {},
    private readonly apiKey?: string,
  ) {}

  async label(name: string, sections: LabelSection[], maxChars: number): Promise<DrugLabel> {
    const raw = await getJson<RawLabelResponse>(buildLabelSearchUrl(name, 25, this.apiKey), SOURCE, this.http);
    const results = raw.results ?? [];
    const best = pickBestLabel(results, name);
    if (!best) throw new Error(`openFDA: no label found for "${name}"`);

    const out: Partial<Record<LabelSection, string>> = {};
    const missing: LabelSection[] = [];
    for (const s of sections) {
      const text = readSection(best, s);
      if (text === undefined) missing.push(s);
      else out[s] = text.length <= maxChars ? text : `${text.slice(0, maxChars).trimEnd()}… [truncated]`;
    }

    return {
      brandNames: best.openfda?.brand_name ?? [],
      genericNames: best.openfda?.generic_name ?? [],
      manufacturer: best.openfda?.manufacturer_name?.[0],
      setId: best.set_id,
      effectiveDate: formatDate(best.effective_time),
      sections: out,
      missingSections: missing,
      url: best.set_id ? `https://dailymed.nlm.nih.gov/dailymed/lookup.cfm?setid=${best.set_id}` : undefined,
      otherMatches: results
        .filter((r) => r !== best)
        .slice(0, 5)
        .map((r) => ({
          brand: r.openfda?.brand_name?.[0] ?? "",
          generic: r.openfda?.generic_name?.[0] ?? "",
          manufacturer: r.openfda?.manufacturer_name?.[0],
          setId: r.set_id,
        })),
      totalMatches: raw.meta?.results?.total ?? results.length,
    };
  }
}
