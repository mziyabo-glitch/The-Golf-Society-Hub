import { describe, expect, it } from "vitest";
import { summarizeSocietyAttendance } from "./societyAttendanceSummary";

describe("summarizeSocietyAttendance", () => {
  it("counts in, out, and paid for the active society only", () => {
    const summary = summarizeSocietyAttendance({
      registrations: [
        { status: "in", paid: true },
        { status: "in", paid: false },
        { status: "out", paid: false },
      ],
      guestCount: 1,
    });
    expect(summary).toEqual({ inCount: 2, outCount: 1, paidCount: 1, guestCount: 1 });
  });
});
