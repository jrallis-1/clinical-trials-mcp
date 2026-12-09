/**
 * Deterministic eligibility pre-screen.
 *
 * Design rule: code decides what can be decided from structured fields
 * (age, sex, healthy volunteers). The free-text criteria are returned split into
 * inclusion / exclusion lists for the model (or a clinician) to reason over.
 * Code never claims a patient IS eligible: the best verdict is "possibly_eligible".
 */
import type { Eligibility } from "../clients/ctgov.js";

export interface PatientProfile {
  ageYears: number;
  sex: "FEMALE" | "MALE";
  healthyVolunteer?: boolean;
}

export type CheckResult = "pass" | "fail" | "unknown";

export interface Check {
  criterion: "minimum_age" | "maximum_age" | "sex" | "healthy_volunteers";
  result: CheckResult;
  detail: string;
}

export interface PrescreenResult {
  verdict: "not_eligible" | "possibly_eligible";
  checks: Check[];
  inclusionCriteria: string[];
  exclusionCriteria: string[];
  note: string;
}

const UNIT_TO_YEARS: Record<string, number> = {
  year: 1,
  month: 1 / 12,
  week: 1 / 52.1775,
  day: 1 / 365.25,
  hour: 1 / 8766,
  minute: 1 / 525960,
};

/** "18 Years" -> 18, "6 Months" -> 0.5. Returns undefined for "N/A" or missing. */
export function parseAgeYears(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = value.trim().match(/^(\d+(?:\.\d+)?)\s*([a-z]+?)s?$/i);
  if (!m) return undefined;
  const factor = UNIT_TO_YEARS[m[2]!.toLowerCase()];
  return factor === undefined ? undefined : Number(m[1]) * factor;
}

/**
 * Split the free-text criteria block into inclusion and exclusion bullet lists.
 * ClinicalTrials.gov uses "Inclusion Criteria:" / "Exclusion Criteria:" headers
 * with markdown-ish bullets ("*", "-", "1.") underneath.
 */
export function splitCriteria(text: string | undefined): { inclusion: string[]; exclusion: string[] } {
  const result = { inclusion: [] as string[], exclusion: [] as string[] };
  if (!text) return result;
  let bucket: string[] | undefined;
  for (const rawLine of text.replace(/\\([<>=])/g, "$1").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    // also "Key Inclusion Criteria", "Main Exclusion Criteria" (thousands of records use these)
    if (/^(?:key\s+|main\s+|major\s+)?inclusion criteria\b/i.test(line)) {
      bucket = result.inclusion;
      continue;
    }
    if (/^(?:key\s+|main\s+|major\s+)?exclusion criteria\b/i.test(line)) {
      bucket = result.exclusion;
      continue;
    }
    const item = line.replace(/^(?:[*\-•]|\d+[.)])\s*/, "").trim();
    if (item) (bucket ?? result.inclusion).push(item);
  }
  return result;
}

export function prescreen(el: Eligibility, patient: PatientProfile): PrescreenResult {
  const checks: Check[] = [];

  const min = parseAgeYears(el.minimumAge);
  checks.push(
    min === undefined
      ? { criterion: "minimum_age", result: "pass", detail: "No minimum age" }
      : {
          criterion: "minimum_age",
          result: patient.ageYears >= min ? "pass" : "fail",
          detail: `Minimum ${el.minimumAge}; patient ${patient.ageYears}`,
        },
  );

  const max = parseAgeYears(el.maximumAge);
  checks.push(
    max === undefined
      ? { criterion: "maximum_age", result: "pass", detail: "No maximum age" }
      : {
          criterion: "maximum_age",
          result: patient.ageYears <= max ? "pass" : "fail",
          detail: `Maximum ${el.maximumAge}; patient ${patient.ageYears}`,
        },
  );

  const sex = el.sex?.toUpperCase();
  checks.push(
    !sex || sex === "ALL"
      ? { criterion: "sex", result: "pass", detail: "All sexes" }
      : {
          criterion: "sex",
          result: sex === patient.sex ? "pass" : "fail",
          detail: `Trial accepts ${sex}; patient ${patient.sex}`,
        },
  );

  if (patient.healthyVolunteer === undefined || el.healthyVolunteers === undefined) {
    checks.push({ criterion: "healthy_volunteers", result: "unknown", detail: "Not specified" });
  } else if (patient.healthyVolunteer && !el.healthyVolunteers) {
    checks.push({
      criterion: "healthy_volunteers",
      result: "fail",
      detail: "Trial does not accept healthy volunteers",
    });
  } else {
    checks.push({ criterion: "healthy_volunteers", result: "pass", detail: "Compatible" });
  }

  // bounded payloads: some records list 60+ criteria
  const clipList = (xs: string[]) => xs.slice(0, 40).map((x) => (x.length > 400 ? `${x.slice(0, 400)}…` : x));
  const split = splitCriteria(el.criteria);
  const inclusion = clipList(split.inclusion);
  const exclusion = clipList(split.exclusion);
  const failed = checks.some((c) => c.result === "fail");
  return {
    verdict: failed ? "not_eligible" : "possibly_eligible",
    checks,
    inclusionCriteria: inclusion,
    exclusionCriteria: exclusion,
    note: failed
      ? "Fails at least one structured criterion."
      : "Structured criteria pass. Review the free-text inclusion/exclusion criteria; final eligibility is decided by the study team.",
  };
}
