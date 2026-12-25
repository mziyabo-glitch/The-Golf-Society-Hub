import { describe, expect, it, vi } from "vitest";

vi.stubGlobal("__DEV__", false);

vi.mock("@/lib/supabase", () => ({
  supabase: {},
}));

vi.mock("@/lib/db_supabase/jointEventRepo", () => ({
  getJointEventTeeSheet: vi.fn(),
}));

vi.mock("@/lib/db_supabase/eventRegistrationRepo", () => ({
  getEventRegistrations: vi.fn(),
  getJointEventRegistrations: vi.fn(),
  isTeeSheetEligible: (r: { status: string; paid: boolean }) => r.status === "in" && r.paid === true,
  scopeEventRegistrations: (regs: unknown[]) => regs,
}));

vi.mock("@/lib/db_supabase/eventGuestRepo", () => ({
  getEventGuests: vi.fn(),
}));

vi.mock("@/lib/jointEventAttendeeVisibility", () => ({
  resolveJointEventRegistrations: vi.fn(),
}));

import { dedupeJointMembers } from "@/lib/jointPersonDedupe";
import {
  expandEligibleMemberIdsAcrossJointPersons,
  jointMembersForEligibilityExpansion,
  sanitizePlayerGroupsForTeeSheetSave,
} from "@/lib/teeSheetEligibility";

describe("joint tee sheet eligibility sanitize", () => {
  it("drops unpaid members and unpaid guests", () => {
    const groups = sanitizePlayerGroupsForTeeSheetSave(
      [
        {
          players: [{ id: "paid-1" }, { id: "unpaid-1" }, { id: "guest-g1" }, { id: "guest-g2" }],
        },
      ],
      {
        eligibleMemberIds: new Set(["paid-1"]),
        eligibleGuestPlayerIds: new Set(["guest-g1"]),
      },
    );
    expect(groups[0]?.players.map((p) => p.id)).toEqual(["paid-1", "guest-g1"]);
  });

  it("keeps a dual-society player when the unpaid membership is the display representative", () => {
    const visibilityMembers = [
      { id: "aaa-zgs-unpaid", society_id: "zgs", name: "Pat Dual" },
      { id: "zzz-m4-paid", society_id: "m4", name: "Pat Dual" },
    ];
    const registrations = [
      {
        member_id: "aaa-zgs-unpaid",
        society_id: "zgs",
        user_id: "user-pat",
        member_email: "pat@example.com",
        member_name: "Pat Dual",
      },
      {
        member_id: "zzz-m4-paid",
        society_id: "m4",
        user_id: "user-pat",
        member_email: "pat@example.com",
        member_name: "Pat Dual",
      },
    ];
    const identityMembers = jointMembersForEligibilityExpansion(visibilityMembers, registrations);
    const representative = dedupeJointMembers(identityMembers, new Map([["zgs", "ZGS"], ["m4", "M4"]]))[0]
      ?.representative.id;
    expect(representative).toBe("aaa-zgs-unpaid");

    const paidMembershipIds = ["zzz-m4-paid"];
    expect(paidMembershipIds.includes(representative!)).toBe(false);

    const candidatePoolOnly = visibilityMembers.filter((m) => paidMembershipIds.includes(m.id));
    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(
      paidMembershipIds,
      jointMembersForEligibilityExpansion(candidatePoolOnly, registrations),
    );
    const groups = sanitizePlayerGroupsForTeeSheetSave(
      [{ players: [{ id: representative! }] }],
      { eligibleMemberIds },
    );
    expect(groups[0]?.players.map((p) => p.id)).toEqual(["aaa-zgs-unpaid"]);
  });

  it("keeps a linked dual member eligible when the paid row is the unlinked placeholder", () => {
    const members = [
      {
        id: "m4-linked-unpaid",
        society_id: "m4",
        user_id: "user-pat",
        name: "Pat Dual",
      },
      {
        id: "zgs-placeholder-paid",
        society_id: "zgs",
        name: "Pat Dual",
      },
    ];
    const representative = dedupeJointMembers(members, new Map([["zgs", "ZGS"], ["m4", "M4"]]))[0]
      ?.representative.id;
    expect(representative).toBe("m4-linked-unpaid");

    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(["zgs-placeholder-paid"], members);
    expect(eligibleMemberIds.has("m4-linked-unpaid")).toBe(true);
  });

  it("does not make a same-name placeholder eligible when the emails differ", () => {
    const members = [
      {
        id: "m4-paid",
        society_id: "m4",
        user_id: "user-alex-paid",
        email: "alex.paid@example.com",
        name: "Alex Smith",
      },
      {
        id: "zgs-unpaid-namesake",
        society_id: "zgs",
        email: "alex.other@example.com",
        name: "Alex Smith",
      },
    ];
    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(["m4-paid"], members);
    expect(eligibleMemberIds.has("zgs-unpaid-namesake")).toBe(false);
    expect(dedupeJointMembers(members, new Map([["m4", "M4"], ["zgs", "ZGS"]]))).toHaveLength(2);
  });

  it("does not hide a paid placeholder behind an unpaid linked namesake", () => {
    const members = [
      {
        id: "m4-linked-unpaid",
        society_id: "m4",
        user_id: "user-alex-linked",
        email: "alex.linked@example.com",
        name: "Alex Smith",
      },
      {
        id: "zgs-placeholder-paid",
        society_id: "zgs",
        email: "alex.other@example.com",
        name: "Alex Smith",
      },
    ];
    const deduped = dedupeJointMembers(members, new Map([["m4", "M4"], ["zgs", "ZGS"]]));
    expect(deduped).toHaveLength(2);
    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(["zgs-placeholder-paid"], members);
    expect(eligibleMemberIds.has("zgs-placeholder-paid")).toBe(true);
    expect(eligibleMemberIds.has("m4-linked-unpaid")).toBe(false);
  });

  it("still merges a placeholder when the linked person is stored under two names", () => {
    const members = [
      { id: "m4-linked", society_id: "m4", user_id: "user-pat", name: "Pat Dual" },
      { id: "zgs-linked-alias", society_id: "zgs", user_id: "user-pat", name: "Patrick Dual" },
      { id: "xxx-placeholder", society_id: "xxx", name: "Pat Dual" },
    ];
    const deduped = dedupeJointMembers(members, new Map([["m4", "M4"], ["zgs", "ZGS"], ["xxx", "XXX"]]));
    expect(deduped).toHaveLength(1);
    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(["xxx-placeholder"], members);
    expect(eligibleMemberIds.has("m4-linked")).toBe(true);
  });

  it("does not name-merge when two unlinked placeholders share a linked member's name", () => {
    const members = [
      { id: "m4-linked", society_id: "m4", user_id: "user-pat", name: "Pat Dual" },
      { id: "zgs-placeholder-a", society_id: "zgs", email: "a@example.com", name: "Pat Dual" },
      { id: "xxx-placeholder-b", society_id: "xxx", email: "b@example.com", name: "Pat Dual" },
    ];
    const forward = expandEligibleMemberIdsAcrossJointPersons(["m4-linked"], members);
    const reverse = expandEligibleMemberIdsAcrossJointPersons(["m4-linked"], [...members].reverse());
    expect(forward.has("zgs-placeholder-a")).toBe(false);
    expect(forward.has("xxx-placeholder-b")).toBe(false);
    expect([...reverse].sort()).toEqual([...forward].sort());
  });

  it("does not merge two linked same-name players with different accounts", () => {
    const members = [
      {
        id: "m4-alex",
        society_id: "m4",
        user_id: "user-alex-1",
        email: "alex1@example.com",
        name: "Alex Smith",
      },
      {
        id: "zgs-alex",
        society_id: "zgs",
        user_id: "user-alex-2",
        email: "alex2@example.com",
        name: "Alex Smith",
      },
    ];
    const eligibleMemberIds = expandEligibleMemberIdsAcrossJointPersons(["m4-alex"], members);
    expect(eligibleMemberIds.has("zgs-alex")).toBe(false);
  });
});
