import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("__DEV__", false);

vi.mock("@/lib/db_supabase/eventRepo", () => ({
  getEvent: vi.fn(),
}));

vi.mock("@/lib/db_supabase/jointEventRepo", () => ({
  getJointEventDetail: vi.fn(),
  getJointEventTeeSheet: vi.fn(),
  getJointMetaForEventIds: vi.fn(),
  mapJointEventToEventDoc: vi.fn((e: unknown) => e),
}));

vi.mock("@/lib/db_supabase/teeGroupsRepo", () => ({
  getTeeGroups: vi.fn().mockResolvedValue([]),
  getTeeGroupPlayers: vi.fn().mockResolvedValue([]),
  teeTimeToDisplay: (t: string) => t.slice(0, 5),
}));

vi.mock("@/lib/db_supabase/eventRegistrationRepo", () => ({
  getEventRegistrations: vi.fn(),
  getJointEventRegistrations: vi.fn(),
  scopeEventRegistrations: (regs: unknown[]) => regs,
  isTeeSheetEligible: (r: { status: string; paid: boolean }) => r.status === "in" && r.paid === true,
}));

vi.mock("@/lib/db_supabase/eventGuestRepo", () => ({
  getEventGuests: vi.fn().mockResolvedValue([]),
}));

vi.mock("@/lib/db_supabase/memberRepo", () => ({
  getMembersBySocietyId: vi.fn(),
  getMembersByIds: vi.fn().mockResolvedValue([]),
  getJointEventMemberVisibility: vi.fn(),
}));

import { loadCanonicalTeeSheet } from "@/lib/teeSheet/canonicalTeeSheet";
import { getEvent } from "@/lib/db_supabase/eventRepo";
import { getJointEventDetail, getJointEventTeeSheet, getJointMetaForEventIds } from "@/lib/db_supabase/jointEventRepo";
import { getJointEventRegistrations } from "@/lib/db_supabase/eventRegistrationRepo";
import { getJointEventMemberVisibility } from "@/lib/db_supabase/memberRepo";

describe("loadCanonicalTeeSheet joint dual-member eligibility", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps a saved dual member when the unpaid membership is the representative", async () => {
    vi.mocked(getJointMetaForEventIds).mockResolvedValue(
      new Map([
        [
          "joint-1",
          { is_joint_event: true, linkedSocietyCount: 2, participantSocietyIds: ["m4", "zgs"] },
        ],
      ]),
    );
    vi.mocked(getEvent).mockResolvedValue({
      id: "joint-1",
      society_id: "m4",
      teeTimePublishedAt: "2026-01-01T00:00:00Z",
      name: "Joint Day",
      playerIds: [],
    } as never);
    vi.mocked(getJointEventDetail).mockResolvedValue({
      participating_societies: [
        { society_id: "m4", society_name: "M4" },
        { society_id: "zgs", society_name: "ZGS" },
      ],
    } as never);
    vi.mocked(getJointEventTeeSheet).mockResolvedValue({
      event: { tee_time_start: "08:00", tee_time_interval: 10 },
      groups: [
        {
          group_number: 1,
          tee_time: "08:00",
          entries: [{ player_id: "aaa-zgs-unpaid", player_name: "Pat Dual" }],
        },
      ],
    } as never);
    vi.mocked(getJointEventRegistrations).mockResolvedValue([
      {
        member_id: "aaa-zgs-unpaid",
        society_id: "zgs",
        status: "in",
        paid: false,
        user_id: "user-pat",
        member_email: "pat@example.com",
        member_name: "Pat Dual",
      },
      {
        member_id: "zzz-m4-paid",
        society_id: "m4",
        status: "in",
        paid: true,
        user_id: "user-pat",
        member_email: "pat@example.com",
        member_name: "Pat Dual",
      },
    ] as never);
    vi.mocked(getJointEventMemberVisibility).mockResolvedValue([
      { id: "aaa-zgs-unpaid", society_id: "zgs", name: "Pat Dual" },
      { id: "zzz-m4-paid", society_id: "m4", name: "Pat Dual" },
    ] as never);

    const canonical = await loadCanonicalTeeSheet("joint-1");
    expect(canonical?.groups.flatMap((g) => g.players.map((p) => p.id))).toEqual(["aaa-zgs-unpaid"]);
  });
});
