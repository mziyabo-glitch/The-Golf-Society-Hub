import { describe, expect, it } from "vitest";
import { isSafeAppInternalPath } from "./safeAppPath";

describe("isSafeAppInternalPath", () => {
  it("accepts in-app relative paths", () => {
    expect(isSafeAppInternalPath("/invite/abc")).toBe(true);
    expect(isSafeAppInternalPath("/(app)/(tabs)")).toBe(true);
  });

  it("rejects protocol-relative, schemes, and backslashes", () => {
    expect(isSafeAppInternalPath("//evil.example/phish")).toBe(false);
    expect(isSafeAppInternalPath("/\\evil")).toBe(false);
    expect(isSafeAppInternalPath("https://evil.example")).toBe(false);
    expect(isSafeAppInternalPath("/javascript:alert(1)")).toBe(false);
    expect(isSafeAppInternalPath("invite/abc")).toBe(false);
  });
});
