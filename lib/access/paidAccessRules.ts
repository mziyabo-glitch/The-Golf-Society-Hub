import { isCaptain, type MemberLike } from "@/lib/rbac";

/** Captains have paid access without consuming a licence seat. */
export function memberHasPaidAccess(member: (MemberLike & { has_seat?: boolean | null }) | null | undefined): boolean {
  if (!member) return false;
  return member.has_seat === true || isCaptain(member);
}
