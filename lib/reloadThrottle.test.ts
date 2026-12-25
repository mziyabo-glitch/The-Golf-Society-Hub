import { describe, expect, it } from "vitest";
import { shouldSkipTimedReload } from "./reloadThrottle";

describe("shouldSkipTimedReload", () => {
  it("does not skip when the society changes", () => {
    expect(
      shouldSkipTimedReload({
        nowMs: 2000,
        lastLoadAtMs: 1000,
        lastSocietyId: "a",
        societyId: "b",
      }),
    ).toBe(false);
  });

  it("skips a repeat load for the same society inside the window", () => {
    expect(
      shouldSkipTimedReload({
        nowMs: 2000,
        lastLoadAtMs: 1000,
        lastSocietyId: "a",
        societyId: "a",
      }),
    ).toBe(true);
  });
});
