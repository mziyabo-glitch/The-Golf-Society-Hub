import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function readSource(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

describe("bottom tab bar integrity", () => {
  it("keeps the custom tab bar mounted on the tabs layout", () => {
    const layout = readSource("app/(app)/(tabs)/_layout.tsx");
    expect(layout).toContain("PremiumTabBar");
    expect(layout).toContain('tabBar={(props) => <PremiumTabBar {...props} />}');
    expect(layout).toMatch(/name="index"[\s\S]*title: "Home"/);
    expect(layout).toMatch(/name="events"[\s\S]*title: "Events"/);
    expect(layout).toMatch(/name="sinbook"[\s\S]*title: "Rivalries"/);
    expect(layout).toMatch(/name="leaderboard"[\s\S]*title: "OOM"/);
    expect(layout).toMatch(/name="more"[\s\S]*title: "More"/);
  });

  it("does not let the PWA install notice cover the bottom menus", () => {
    const notice = readSource("components/pwa/PwaInstallNotice.tsx");
    const rootLayout = readSource("app/_layout.tsx");

    expect(notice).not.toMatch(/position:\s*["']absolute["']/);
    expect(notice).not.toMatch(/bottom:\s*spacing/);
    expect(notice).not.toMatch(/zIndex:\s*9999/);
    expect(rootLayout).toContain("<PwaInstallNotice");
    expect(rootLayout).toContain("<OfflineNetworkBanner");
    expect(rootLayout.indexOf("<PwaInstallNotice")).toBeLessThan(rootLayout.indexOf("<Stack"));
  });
});
