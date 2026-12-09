/**
 * Release switch for the Pembelian module. Off unless explicitly "true": with it off the console hides both Pembelian
 * entries, every /purchase page answers 404 and every /api/purchase route answers 404 before reading a session or the
 * database. Read-only history and the gated staging writer each still need their own release authorization.
 */
export function purchaseModuleEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.PURCHASE_MODULE_ENABLED === 'true';
}
