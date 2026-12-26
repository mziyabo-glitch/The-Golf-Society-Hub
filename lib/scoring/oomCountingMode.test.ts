import { describe, expect, it } from "vitest";
import {
  canManageOomCountingMode,
  formatOomCountingRuleLabel,
  formatOomEventsColumn,
  formatOomPlayedCountedLabel,
  parseOomBestN,
  parseSocietyOomCountingRule,
  validateOomCountingSave,
} from "@/lib/scoring/oomCountingMode";
import { getPermissionsForMember } from "@/lib/rbac";

describe("parseSocietyOomCountingRule", () => {
  it("defaults missing society settings to all OOM games", () => {
    expect(parseSocietyOomCountingRule(null)).toEqual({ mode: "all", bestN: null });
    expect(parseSocietyOomCountingRule({})).toEqual({ mode: "all", bestN: null });
  });

  it("reads snake_case society columns", () => {
    expect(parseSocietyOomCountingRule({ oom_counting_mode: "best_n", oom_best_n: 8 })).toEqual({
      mode: "best_n",
      bestN: 8,
    });
  });

  it("falls back to best 8 when best_n mode is missing N", () => {
    expect(parseSocietyOomCountingRule({ oom_counting_mode: "best_n" })).toEqual({
      mode: "best_n",
      bestN: 8,
    });
  });
});

describe("validateOomCountingSave", () => {
  it("accepts all-games mode", () => {
    expect(validateOomCountingSave({ mode: "all" })).toEqual({
      ok: true,
      rule: { mode: "all", bestN: null },
    });
  });

  it("accepts best 8, best 10, and custom N", () => {
    expect(validateOomCountingSave({ mode: "best_n", bestN: 8 }).ok).toBe(true);
    expect(validateOomCountingSave({ mode: "best_n", bestN: 10 }).ok).toBe(true);
    expect(validateOomCountingSave({ mode: "best_n", bestN: 6 })).toEqual({
      ok: true,
      rule: { mode: "best_n", bestN: 6 },
    });
  });

  it("rejects invalid N values", () => {
    expect(validateOomCountingSave({ mode: "best_n", bestN: 0 }).ok).toBe(false);
    expect(validateOomCountingSave({ mode: "best_n", bestN: -2 }).ok).toBe(false);
    expect(validateOomCountingSave({ mode: "best_n", bestN: 1.5 }).ok).toBe(false);
    expect(validateOomCountingSave({ mode: "best_n", bestN: 100 }).ok).toBe(false);
    expect(validateOomCountingSave({ mode: "best_n" }).ok).toBe(false);
    expect(validateOomCountingSave({ mode: "drop_worst" }).ok).toBe(false);
  });
});

describe("parseOomBestN", () => {
  it("accepts integer strings and rejects junk", () => {
    expect(parseOomBestN("8")).toBe(8);
    expect(parseOomBestN(" 10 ")).toBe(10);
    expect(parseOomBestN("eight")).toBeNull();
    expect(parseOomBestN("")).toBeNull();
  });
});

describe("counting rule labels", () => {
  it("shows the active rule and counted vs played", () => {
    expect(formatOomCountingRuleLabel({ mode: "all", bestN: null })).toBe("All OOM games count");
    expect(formatOomCountingRuleLabel({ mode: "best_n", bestN: 8 })).toBe("Best 8 OOM games count");
    expect(formatOomPlayedCountedLabel(10, 8, { mode: "best_n", bestN: 8 })).toBe("8 counted · 10 played");
    expect(formatOomEventsColumn(10, 8, { mode: "best_n", bestN: 8 })).toBe("8/10");
    expect(formatOomEventsColumn(0, 0, { mode: "best_n", bestN: 8 })).toBe("0");
    expect(formatOomEventsColumn(4, 4, { mode: "all", bestN: null })).toBe("4");
  });
});

describe("ManCo counting-mode permission", () => {
  it("allows every ManCo role and blocks ordinary members", () => {
    expect(canManageOomCountingMode({ role: "CAPTAIN" })).toBe(true);
    expect(canManageOomCountingMode({ role: "secretary" })).toBe(true);
    expect(canManageOomCountingMode({ roles: ["TREASURER"] })).toBe(true);
    expect(canManageOomCountingMode({ role: "HANDICAPPER" })).toBe(true);
    expect(canManageOomCountingMode({ role: "MEMBER" })).toBe(false);
    expect(canManageOomCountingMode(null)).toBe(false);

    expect(getPermissionsForMember({ id: "1", role: "SECRETARY" }).canManageOomCountingMode).toBe(true);
    expect(getPermissionsForMember({ id: "1", role: "MEMBER" }).canManageOomCountingMode).toBe(false);
  });
});
