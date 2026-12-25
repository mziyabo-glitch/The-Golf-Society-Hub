import { describe, expect, it } from "vitest";
import { memberHasPaidAccess } from "./paidAccessRules";

describe("memberHasPaidAccess", () => {
  it("lets a founding captain use paid features without a seat", () => {
    expect(memberHasPaidAccess({ id: "c1", role: "captain", has_seat: false })).toBe(true);
  });

  it("still requires a seat for an ordinary member", () => {
    expect(memberHasPaidAccess({ id: "m1", role: "member", has_seat: false })).toBe(false);
    expect(memberHasPaidAccess({ id: "m1", role: "member", has_seat: true })).toBe(true);
  });
});
