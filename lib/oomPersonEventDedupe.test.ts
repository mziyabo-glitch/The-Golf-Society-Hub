import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({
  supabase: {},
}));

import { dedupeOomRowsByPersonAndEvent } from "@/lib/db_supabase/resultsRepo";
import type { MemberDoc } from "@/lib/db_supabase/memberRepo";

describe("dedupeOomRowsByPersonAndEvent", () => {
  it("counts one person once per event when duplicate member rows exist", () => {
    const members = new Map<string, MemberDoc>([
      ["m1", { id: "m1", society_id: "s1", user_id: "u1", name: "Pat", email: "pat@example.com" }],
      ["m2", { id: "m2", society_id: "s1", user_id: "u1", name: "Pat", email: "pat@example.com" }],
    ]);
    const rows = [
      { event_id: "e1", member_id: "m1", points: 25, updated_at: "2026-06-01T00:00:00Z" },
      { event_id: "e1", member_id: "m2", points: 25, updated_at: "2026-06-02T00:00:00Z" },
      { event_id: "e2", member_id: "m1", points: 18, updated_at: "2026-07-01T00:00:00Z" },
    ];
    const deduped = dedupeOomRowsByPersonAndEvent(rows, members);
    expect(deduped).toHaveLength(2);
    expect(deduped.reduce((sum, r) => sum + r.points, 0)).toBe(43);
  });
});
