import { validatePurchaseWriteConfig } from '../db/prisma-purchase-write.ts';

export function purchaseStagingWritesAvailable(): boolean {
  try {
    validatePurchaseWriteConfig();
    return true;
  } catch {
    return false;
  }
}
