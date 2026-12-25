import { describe, expect, it } from "vitest";
import { LICENCE_PURCHASE_UNAVAILABLE, purchaseService } from "./purchaseService";

describe("purchaseService", () => {
  it("never reports a successful licence purchase", async () => {
    const result = await purchaseService.purchaseSocietyLicences(2);
    expect(result.success).toBe(false);
    expect(result.error).toBe(LICENCE_PURCHASE_UNAVAILABLE);
  });

  it("never reports a successful restore", async () => {
    const result = await purchaseService.restorePurchases();
    expect(result.success).toBe(false);
    expect(result.error).toBe(LICENCE_PURCHASE_UNAVAILABLE);
  });
});
