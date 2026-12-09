import { describe, expect, it } from "vitest";
import { parseAgeYears, prescreen, splitCriteria } from "../src/domain/eligibility.js";

describe("parseAgeYears", () => {
  it.each([
    ["18 Years", 18],
    ["1 Year", 1],
    ["6 Months", 0.5],
    ["65 years", 65],
  ])("%s -> %d", (input, expected) => {
    expect(parseAgeYears(input)).toBeCloseTo(expected, 5);
  });

  it("handles weeks and days", () => {
    expect(parseAgeYears("2 Weeks")).toBeCloseTo(0.0383, 3);
    expect(parseAgeYears("28 Days")).toBeCloseTo(0.0767, 3);
  });

  it.each([undefined, "", "N/A", "eighteen years", "18 Fortnights"])("returns undefined for %s", (input) => {
    expect(parseAgeYears(input)).toBeUndefined();
  });
});

describe("splitCriteria", () => {
  it("splits inclusion and exclusion bullets", () => {
    const text = [
      "Inclusion Criteria:",
      "",
      "* Age \\>= 18 years",
      "* HbA1c 7.0-10.5%",
      "",
      "Exclusion Criteria:",
      "",
      "1. Type 1 diabetes",
      "2) Pregnancy",
    ].join("\n");
    expect(splitCriteria(text)).toEqual({
      inclusion: ["Age >= 18 years", "HbA1c 7.0-10.5%"],
      exclusion: ["Type 1 diabetes", "Pregnancy"],
    });
  });

  it("treats text without headers as inclusion", () => {
    expect(splitCriteria("- adults with asthma")).toEqual({ inclusion: ["adults with asthma"], exclusion: [] });
  });

  it("handles missing text", () => {
    expect(splitCriteria(undefined)).toEqual({ inclusion: [], exclusion: [] });
  });
});

describe("prescreen", () => {
  const adultsAll = { sex: "ALL", minimumAge: "18 Years", maximumAge: "75 Years", healthyVolunteers: false };

  it("never says eligible, only possibly_eligible", () => {
    const r = prescreen(adultsAll, { ageYears: 40, sex: "FEMALE" });
    expect(r.verdict).toBe("possibly_eligible");
    expect(r.checks.find((c) => c.criterion === "healthy_volunteers")?.result).toBe("unknown");
  });

  it("fails on age below minimum and above maximum", () => {
    expect(prescreen(adultsAll, { ageYears: 17, sex: "MALE" }).verdict).toBe("not_eligible");
    expect(prescreen(adultsAll, { ageYears: 76, sex: "MALE" }).verdict).toBe("not_eligible");
  });

  it("accepts boundary ages", () => {
    expect(prescreen(adultsAll, { ageYears: 18, sex: "MALE" }).verdict).toBe("possibly_eligible");
    expect(prescreen(adultsAll, { ageYears: 75, sex: "MALE" }).verdict).toBe("possibly_eligible");
  });

  it("fails on sex mismatch", () => {
    const r = prescreen({ ...adultsAll, sex: "FEMALE" }, { ageYears: 30, sex: "MALE" });
    expect(r.verdict).toBe("not_eligible");
    expect(r.checks.find((c) => c.criterion === "sex")?.result).toBe("fail");
  });

  it("fails a healthy volunteer when the trial does not accept them", () => {
    const r = prescreen(adultsAll, { ageYears: 30, sex: "MALE", healthyVolunteer: true });
    expect(r.verdict).toBe("not_eligible");
  });

  it("passes when the trial sets no age limits", () => {
    const r = prescreen({ sex: "ALL" }, { ageYears: 3, sex: "FEMALE", healthyVolunteer: false });
    expect(r.verdict).toBe("possibly_eligible");
  });
});

describe("splitCriteria with 'Key' headers", () => {
  it("recognises Key Inclusion / Key Exclusion Criteria (common in industry trials)", () => {
    const text =
      "Key Inclusion Criteria:\n\n* Adults 18-75\n\nKey Exclusion Criteria:\n\n* Prior GLP-1 use\n* Pregnancy";
    expect(splitCriteria(text)).toEqual({ inclusion: ["Adults 18-75"], exclusion: ["Prior GLP-1 use", "Pregnancy"] });
  });
});
