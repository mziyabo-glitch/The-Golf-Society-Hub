import { describe, expect, it } from "vitest";
import { canManageOomCountingMode, formatOomCountingRuleLabel } from "@/lib/scoring/oomCountingMode";

describe("OOM counting UI contract", () => {
  it("shows ManCo controls only for ManCo roles", () => {
    expect(canManageOomCountingMode({ role: "CAPTAIN" })).toBe(true);
    expect(canManageOomCountingMode({ role: "HANDICAPPER" })).toBe(true);
    expect(canManageOomCountingMode({ role: "MEMBER" })).toBe(false);
  });

  it("always has a member-visible counting rule label", () => {
    expect(formatOomCountingRuleLabel({ mode: "all", bestN: null })).toMatch(/All OOM games count/);
    expect(formatOomCountingRuleLabel({ mode: "best_n", bestN: 10 })).toMatch(/Best 10 OOM games count/);
  });
});
