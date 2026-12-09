/**
 * ClinicalTrials.gov API v2 client.
 * Docs: https://clinicaltrials.gov/data-api/api
 * Maps the verbose protocolSection into small, model-friendly shapes.
 */
import { getJson, type HttpOptions } from "./http.js";

const BASE = "https://clinicaltrials.gov/api/v2";
const SOURCE = "ClinicalTrials.gov";

export const STUDY_STATUSES = [
  "RECRUITING",
  "NOT_YET_RECRUITING",
  "ENROLLING_BY_INVITATION",
  "ACTIVE_NOT_RECRUITING",
  "COMPLETED",
  "SUSPENDED",
  "TERMINATED",
  "WITHDRAWN",
] as const;
export type StudyStatus = (typeof STUDY_STATUSES)[number];

export const PHASES = ["EARLY_PHASE1", "PHASE1", "PHASE2", "PHASE3", "PHASE4", "NA"] as const;
export type Phase = (typeof PHASES)[number];

export interface SearchParams {
  condition?: string;
  intervention?: string;
  term?: string;
  location?: string;
  statuses?: StudyStatus[];
  phases?: Phase[];
  pageSize?: number;
  pageToken?: string;
}

export interface TrialSummary {
  nctId: string;
  title: string;
  status: string;
  phases: string[];
  conditions: string[];
  interventions: string[];
  sponsor?: string;
  enrollment?: number;
  countries: string[];
  url: string;
}

export interface SearchResult {
  totalCount: number;
  trials: TrialSummary[];
  nextPageToken?: string;
}

export interface Eligibility {
  sex?: string;
  minimumAge?: string;
  maximumAge?: string;
  healthyVolunteers?: boolean;
  criteria?: string;
}

export interface TrialDetail extends TrialSummary {
  officialTitle?: string;
  studyType?: string;
  briefSummary?: string;
  startDate?: string;
  primaryCompletionDate?: string;
  interventionDetails: { type?: string; name: string }[];
  primaryOutcomes: string[];
  eligibility: Eligibility;
  locationCount: number;
  lastUpdated?: string;
}

// --- raw API shapes (only the fields we read) ---------------------------------
interface RawStudy {
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string; officialTitle?: string };
    statusModule?: {
      overallStatus?: string;
      startDateStruct?: { date?: string };
      primaryCompletionDateStruct?: { date?: string };
      lastUpdatePostDateStruct?: { date?: string };
    };
    sponsorCollaboratorsModule?: { leadSponsor?: { name?: string } };
    descriptionModule?: { briefSummary?: string };
    conditionsModule?: { conditions?: string[] };
    designModule?: { studyType?: string; phases?: string[]; enrollmentInfo?: { count?: number } };
    armsInterventionsModule?: { interventions?: { type?: string; name?: string }[] };
    outcomesModule?: { primaryOutcomes?: { measure?: string }[] };
    eligibilityModule?: {
      eligibilityCriteria?: string;
      healthyVolunteers?: boolean;
      sex?: string;
      minimumAge?: string;
      maximumAge?: string;
    };
    contactsLocationsModule?: { locations?: { country?: string }[] };
  };
}

interface RawSearch {
  totalCount?: number;
  studies?: RawStudy[];
  nextPageToken?: string;
}

const SEARCH_FIELDS = [
  "NCTId",
  "BriefTitle",
  "OverallStatus",
  "Phase",
  "Condition",
  "InterventionName",
  "LeadSponsorName",
  "EnrollmentCount",
  "LocationCountry",
].join(",");

export const trialUrl = (nctId: string) => `https://clinicaltrials.gov/study/${nctId}`;

function uniqueCountries(study: RawStudy, max = 10): string[] {
  const all = study.protocolSection?.contactsLocationsModule?.locations ?? [];
  return [...new Set(all.map((l) => l.country).filter((c): c is string => !!c))].slice(0, max);
}

function toSummary(study: RawStudy): TrialSummary {
  const ps = study.protocolSection ?? {};
  const nctId = ps.identificationModule?.nctId ?? "unknown";
  return {
    nctId,
    title: ps.identificationModule?.briefTitle ?? "",
    status: ps.statusModule?.overallStatus ?? "UNKNOWN",
    phases: ps.designModule?.phases ?? [],
    conditions: ps.conditionsModule?.conditions ?? [],
    interventions: (ps.armsInterventionsModule?.interventions ?? []).map((i) => i.name).filter((n): n is string => !!n),
    sponsor: ps.sponsorCollaboratorsModule?.leadSponsor?.name,
    enrollment: ps.designModule?.enrollmentInfo?.count,
    countries: uniqueCountries(study),
    url: trialUrl(nctId),
  };
}

export function truncate(text: string | undefined, max: number): string | undefined {
  if (text === undefined) return undefined;
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}… [truncated]`;
}

export function buildSearchUrl(p: SearchParams): string {
  const q = new URLSearchParams();
  if (p.condition) q.set("query.cond", p.condition);
  if (p.intervention) q.set("query.intr", p.intervention);
  if (p.term) q.set("query.term", p.term);
  if (p.location) q.set("query.locn", p.location);
  if (p.statuses?.length) q.set("filter.overallStatus", p.statuses.join(","));
  if (p.phases?.length) q.set("filter.advanced", `AREA[Phase](${p.phases.join(" OR ")})`);
  q.set("pageSize", String(p.pageSize ?? 10));
  if (p.pageToken) q.set("pageToken", p.pageToken);
  q.set("countTotal", "true");
  q.set("fields", SEARCH_FIELDS);
  return `${BASE}/studies?${q.toString()}`;
}

export class ClinicalTrialsClient {
  constructor(private readonly http: HttpOptions = {}) {}

  async search(p: SearchParams): Promise<SearchResult> {
    const raw = await getJson<RawSearch>(buildSearchUrl(p), SOURCE, this.http);
    return {
      totalCount: raw.totalCount ?? raw.studies?.length ?? 0,
      trials: (raw.studies ?? []).map(toSummary),
      nextPageToken: raw.nextPageToken,
    };
  }

  async get(nctId: string): Promise<TrialDetail> {
    const raw = await getJson<RawStudy>(`${BASE}/studies/${encodeURIComponent(nctId)}`, SOURCE, this.http);
    const ps = raw.protocolSection ?? {};
    const el = ps.eligibilityModule ?? {};
    return {
      ...toSummary(raw),
      officialTitle: ps.identificationModule?.officialTitle,
      studyType: ps.designModule?.studyType,
      briefSummary: truncate(ps.descriptionModule?.briefSummary, 1500),
      startDate: ps.statusModule?.startDateStruct?.date,
      primaryCompletionDate: ps.statusModule?.primaryCompletionDateStruct?.date,
      lastUpdated: ps.statusModule?.lastUpdatePostDateStruct?.date,
      interventionDetails: (ps.armsInterventionsModule?.interventions ?? [])
        .filter((i) => !!i.name)
        .map((i) => ({ type: i.type, name: i.name as string })),
      primaryOutcomes: (ps.outcomesModule?.primaryOutcomes ?? [])
        .map((o) => o.measure)
        .filter((m): m is string => !!m)
        .slice(0, 5),
      eligibility: {
        sex: el.sex,
        minimumAge: el.minimumAge,
        maximumAge: el.maximumAge,
        healthyVolunteers: el.healthyVolunteers,
        criteria: el.eligibilityCriteria,
      },
      locationCount: ps.contactsLocationsModule?.locations?.length ?? 0,
    };
  }
}
