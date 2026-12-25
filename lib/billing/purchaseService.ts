// Purchase service abstraction for in-app licence purchases.
// Seat grants must come from a verified payment webhook (service_role).
// The previous dev stub always succeeded and is no longer used.

export type PurchaseResult = {
  success: boolean;
  transactionId?: string;
  error?: string;
};

export type RestoreResult = {
  success: boolean;
  restoredQuantity?: number;
  error?: string;
};

export interface PurchaseService {
  purchaseSocietyLicences(quantity: number): Promise<PurchaseResult>;
  restorePurchases(): Promise<RestoreResult>;
}

export const LICENCE_PURCHASE_UNAVAILABLE =
  "Licence purchases are unavailable until a verified payment provider is connected.";

class UnavailablePurchaseService implements PurchaseService {
  async purchaseSocietyLicences(quantity: number): Promise<PurchaseResult> {
    if (quantity < 1 || quantity > 100) {
      return { success: false, error: "Quantity must be between 1 and 100." };
    }
    return { success: false, error: LICENCE_PURCHASE_UNAVAILABLE };
  }

  async restorePurchases(): Promise<RestoreResult> {
    return { success: false, error: LICENCE_PURCHASE_UNAVAILABLE };
  }
}

export const purchaseService: PurchaseService = new UnavailablePurchaseService();
