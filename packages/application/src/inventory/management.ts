import { InventoryError, inventoryId, parseStockOpnameCreate, parseStockOpnameCount, parseStockOpnameImport, parseWarehouse, type InventoryItem, type StockOpname, type StockOpnameDetail, type Warehouse, type StockOpnameCreate, type StockOpnameCount, type StockOpnameImport, type StockOpnameImportResult, type WarehouseInput } from '@koperasi/domain/inventory';

/** `canSupervise` (legacy role 1-3) is required for every approval. */
export type InventoryContext = { userId: number; companyId: number; canSwitchBranch: boolean; canSupervise?: boolean };
export interface InventoryRepository {
  list(ctx: InventoryContext): Promise<StockOpname[]>;
  detail(ctx: InventoryContext, id: number): Promise<StockOpnameDetail>;
  items(ctx: InventoryContext, term: string): Promise<InventoryItem[]>;
  warehouses(ctx: InventoryContext): Promise<Warehouse[]>;
  saveWarehouse(ctx: InventoryContext, input: WarehouseInput): Promise<Warehouse>;
  create(ctx: InventoryContext, input: StockOpnameCreate, now: Date): Promise<StockOpname>;
  count(ctx: InventoryContext, input: StockOpnameCount, now: Date): Promise<StockOpnameDetail>;
  importCounts(ctx: InventoryContext, input: StockOpnameImport, now: Date): Promise<StockOpnameImportResult>;
  approve(ctx: InventoryContext, id: number, now: Date, force?: boolean): Promise<StockOpnameDetail>;
  cancel(ctx: InventoryContext, id: number, now: Date): Promise<void>;
}
export class InventoryManagement {
  private readonly repository: InventoryRepository;
  constructor(repository: InventoryRepository) { this.repository = repository; }
  async list(ctx: InventoryContext) { return this.repository.list(ctx); }
  async detail(ctx: InventoryContext, id: number) { return this.repository.detail(ctx, inventoryId(id)); }
  async items(ctx: InventoryContext, term: string) {
    if (typeof term !== 'string' || term.length > 100) throw new InventoryError('INVALID_INPUT');
    return this.repository.items(ctx, term.trim());
  }
  async warehouses(ctx: InventoryContext) {
    if (!ctx.canSwitchBranch) throw new InventoryError('FORBIDDEN');
    return this.repository.warehouses(ctx);
  }
  async saveWarehouse(ctx: InventoryContext, value: unknown) {
    if (!ctx.canSwitchBranch) throw new InventoryError('FORBIDDEN');
    return this.repository.saveWarehouse(ctx, parseWarehouse(value));
  }
  async create(ctx: InventoryContext, value: unknown, now: Date) { return this.repository.create(ctx, parseStockOpnameCreate(value), now); }
  async count(ctx: InventoryContext, value: unknown, now: Date) { return this.repository.count(ctx, parseStockOpnameCount(value), now); }
  async importCounts(ctx: InventoryContext, value: unknown, now: Date) { return this.repository.importCounts(ctx, parseStockOpnameImport(value), now); }
  /** `force` approves a draft whose products were unlocked or restocked by another application after the count, applying the variance to current stock; supervisors only. */
  async approve(ctx: InventoryContext, id: number, now: Date, force: unknown = false) {
    if (!ctx.canSupervise) throw new InventoryError('FORBIDDEN');
    if (typeof force !== 'boolean') throw new InventoryError('INVALID_INPUT');
    return this.repository.approve(ctx, inventoryId(id), now, force);
  }
  async cancel(ctx: InventoryContext, id: number, now: Date) { return this.repository.cancel(ctx, inventoryId(id), now); }
}
