import { describe, expect, it } from "vitest";
import { membershipGuardRedirecting } from "./membershipGuardRedirect";

describe("membershipGuardRedirecting", () => {
  it("is true only while a stale pointer is being cleared", () => {
    expect(membershipGuardRedirecting(true, false)).toBe(true);
    expect(membershipGuardRedirecting(true, true)).toBe(false);
    expect(membershipGuardRedirecting(false, false)).toBe(false);
  });
});
