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

import {
  expandEligibleMemberIdsAcrossJointPersons,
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

  it("treats a dual member representative as eligible when the other membership is paid", () => {
    const expanded = expandEligibleMemberIdsAcrossJointPersons(["m4-paid"], [
      { id: "m4-paid", user_id: "u1", name: "Pat" },
      { id: "zgs-unpaid", user_id: "u1", name: "Pat" },
    ]);
    expect(expanded.has("zgs-unpaid")).toBe(true);
  });
});
