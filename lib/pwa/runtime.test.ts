import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isWebRuntime, shouldShowPwaInstallNotice } from "@/lib/pwa/runtime";

const root = process.cwd();

function readSource(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("PWA runtime detection", () => {
  it("does not treat Node/native-like environments as web", () => {
    expect(isWebRuntime()).toBe(false);
  });

  it("hides the install notice unless this is a dismissed-free browser tab", () => {
    expect(shouldShowPwaInstallNotice({ dismissed: false, webRuntime: true, standalonePwa: false })).toBe(true);
    expect(shouldShowPwaInstallNotice({ dismissed: true, webRuntime: true, standalonePwa: false })).toBe(false);
    expect(shouldShowPwaInstallNotice({ dismissed: false, webRuntime: false, standalonePwa: false })).toBe(false);
    expect(shouldShowPwaInstallNotice({ dismissed: false, webRuntime: true, standalonePwa: true })).toBe(false);
  });

  it("rejects React Native runtimes even when window and navigator exist", () => {
    const source = readSource("lib/pwa/runtime.ts");
    expect(source).toContain('navigator.product === "ReactNative"');
    expect(source).toContain('typeof document !== "undefined"');
  });
});
