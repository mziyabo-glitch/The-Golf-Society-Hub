import { describe, expect, it } from "vitest";
import { canManageOomCountingMode, formatOomCountingRuleLabel } from "@/lib/scoring/oomCountingMode";
import { findOomEntryForMember, indexOomEntriesByMemberId } from "@/lib/scoring/oomMemberLookup";
import type { OrderOfMeritEntry } from "@/lib/db_supabase/resultsRepo";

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

  it("finds a joint member's OOM row from an alias id", () => {
    const entry: OrderOfMeritEntry = {
      memberId: "rep",
      memberName: "Alex",
      totalPoints: 25,
      eventsPlayed: 2,
      eventsCounted: 2,
      countedEventIds: ["e1", "e2"],
      aliasMemberIds: ["rep", "alias"],
      rank: 1,
    };
    expect(findOomEntryForMember([entry], "alias")?.rank).toBe(1);
    expect(indexOomEntriesByMemberId([entry]).get("alias")?.memberId).toBe("rep");
  });
});
