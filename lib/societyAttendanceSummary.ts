export type SocietyAttendanceSummary = {
  inCount: number;
  outCount: number;
  paidCount: number;
  guestCount: number;
};

export function summarizeSocietyAttendance(input: {
  registrations: { status: string; paid?: boolean }[];
  guestCount: number;
}): SocietyAttendanceSummary {
  return {
    inCount: input.registrations.filter((r) => r.status === "in").length,
    outCount: input.registrations.filter((r) => r.status === "out").length,
    paidCount: input.registrations.filter((r) => r.paid).length,
    guestCount: input.guestCount,
  };
}
