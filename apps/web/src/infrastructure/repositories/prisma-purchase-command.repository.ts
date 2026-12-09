import { createHash } from 'node:crypto';
import { capLockWait } from '../db/lock-wait.ts';
import { Prisma, type PrismaClient } from '@prisma/client';
import { toMinorUnits } from '@koperasi/domain/money';
import {
  assertPurchaseTransition, calculatePurchase, purchaseStockDeltas,
  type PurchaseContext, type PurchaseCommandResult, type SavePurchase,
} from '@koperasi/domain/purchase';
import {
  purchaseCommandKey, purchaseCommandPermissions, type PurchaseCommand, type PurchaseCommandRepository,
  type PurchaseOperation,
} from '@koperasi/application/purchase/commands';
import {
  activeTaxRates, dbc, lastId, lockItems, money, periodDate, postStock, recordPayment, reject, sourceLines,
  supplierBalance, updateBalance, writeHeader, writeLines, type Db, type Header, type Item, type SourceLine,
  type Totals,
} from './purchase-command-sources.ts';

type Saved = { actor_id: number; operation: PurchaseOperation; request_hash: Uint8Array; result_json: string };
type Company = { purchase_init: string; purchase_return_init: string };
type Context = PurchaseContext & { username: string; today: string; now: Date; company: Company };
type Effect = {
  code: string; status: PurchaseCommandResult['status']; posting: PurchaseCommandResult['posting'];
  totalSen: number; sourceTable: string; sourceId: number; snapshot: object;
};
type FaultStage = 'header' | 'detail' | 'stock' | 'master' | 'payment' | 'audit' | 'revision' | 'command';

const months = ['I','II','III','IV','V','VI','VII','VIII','IX','X','XI','XII'];
const day = (now: Date) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const hash = (command: PurchaseCommand) => createHash('sha256').update(JSON.stringify(command)).digest();
const returnBit = (header: Header) => header.return_bit === '1';

function retryable(error: unknown) {
  const e = error as { code?: string; meta?: { code?: string } };
  return e.code === 'P2034' || (e.code === 'P2010' && ['1205', '1213'].includes(String(e.meta?.code)));
}

async function lookup(db: Db, companyId: number, key: string): Promise<Saved | null> {
  const [row] = await db.$queryRaw<Saved[]>`SELECT actor_id,operation,request_hash,result_json FROM nx_purchase_command
    WHERE company_id=${companyId} AND command_key=${Buffer.from(key)}`;
  return row ?? null;
}

function decode(row: Saved): { permissions: string[]; result: PurchaseCommandResult } {
  return JSON.parse(row.result_json);
}

async function scopedHeader(db: Db, ctx: PurchaseContext, id: number): Promise<Header> {
  const [header] = await db.$queryRaw<Header[]>`SELECT h.id,h.company_id,h.supplier_id,h.purchase_code,DATE_FORMAT(h.purchase_date,'%Y-%m-%d') AS purchase_date,
    h.purchase_status,h.jenis_pembelian,h.return_bit,CAST(h.grand_total AS DECIMAL(18,2)) AS grand_total,
    CAST(h.paid_amount AS DECIMAL(18,2)) AS paid_amount,CAST(h.tot_discount_to_all_amt AS DECIMAL(18,2)) AS tot_discount_to_all_amt,
    CAST(h.other_charges_amt AS DECIMAL(18,2)) AS other_charges_amt,CAST(h.round_off AS DECIMAL(18,2)) AS round_off,
    m.version,m.state,m.last_event_id FROM db_purchase h LEFT JOIN nx_purchase_document m ON m.purchase_id=h.id AND m.company_id=h.company_id
    WHERE h.id=${id} AND h.company_id=${ctx.companyId}`;
  if (!header) reject('NOT_FOUND');
  return header;
}

export class PrismaPurchaseCommandRepository implements PurchaseCommandRepository {
  private readonly db: PrismaClient;
  private readonly checkpoint?: (stage: FaultStage) => void;

  constructor(db: PrismaClient, checkpoint?: (stage: FaultStage) => void) {
    this.db = db;
    this.checkpoint = checkpoint;
  }

  async result(ctx: PurchaseContext, commandKey: string) {
    const row = await lookup(this.db, ctx.companyId, commandKey);
    if (!row || row.actor_id !== ctx.userId) return null;
    return { operation: row.operation, ...decode(row) };
  }

  async execute(ctx: PurchaseContext, command: PurchaseCommand, now: Date): Promise<PurchaseCommandResult> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.db.$transaction((tx) => this.commit(tx, ctx, command, now), {
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 5000, timeout: 15000,
        });
      } catch (error) {
        if (attempt >= 2 || !retryable(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 20 * (attempt + 1) + Math.random() * 20));
      }
    }
  }

  private async commit(tx: Db, ctx: PurchaseContext, command: PurchaseCommand, now: Date) {
    await capLockWait(tx);
    const { companyId, userId, roleId } = ctx;
    const [company] = await tx.$queryRaw<Company[]>`SELECT purchase_init,purchase_return_init
      FROM db_company WHERE id=${companyId} AND status=1 FOR UPDATE`;
    if (!company) reject('FORBIDDEN');
    const slugs = purchaseCommandPermissions(command);
    const [actor] = await tx.$queryRaw<{ username: string }[]>(Prisma.sql`SELECT u.username
      FROM db_users u JOIN db_roles r ON r.id=u.role_id AND r.status=1
      WHERE u.id=${userId} AND u.role_id=${roleId} AND u.status=1 AND (u.role_id<=2 OR u.company_id=${companyId})
      AND (SELECT COUNT(DISTINCT p.permissions) FROM db_permissions p WHERE p.role_id=u.role_id AND p.permissions IN (${Prisma.join(slugs)}))=${slugs.length}
      FOR UPDATE`);
    if (!actor) reject('FORBIDDEN');
    const key = purchaseCommandKey(command);
    const digest = hash(command);
    const saved = await lookup(tx, companyId, key);
    if (saved) {
      if (saved.actor_id !== userId || saved.operation !== command.operation || !digest.equals(Buffer.from(saved.request_hash))) reject('KEY_CONFLICT');
      return { ...decode(saved).result, replayed: true };
    }

    const context: Context = { ...ctx, username: actor.username, today: day(now), now, company };
    const previous = 'purchaseId' in command ? await scopedHeader(tx, ctx, command.purchaseId) : null;
    if (previous && previous.version === null) reject('HISTORICAL_RECONCILIATION_REQUIRED');
    const expected = 'input' in command ? command.input.expectedVersion : command.expectedVersion;
    if (previous && Number(previous.version) !== expected) reject('VERSION_CONFLICT');
    if (previous?.state === 'reversed') reject('INVALID_TRANSITION');
    if (('input' in command && command.input.kind !== 'Reguler') || (previous && previous.jenis_pembelian !== 'Reguler')) reject('UNSUPPORTED_POLICY', 'kind');
    const supplierId = 'input' in command ? command.input.supplierId : previous!.supplier_id;
    const suppliers = [...new Set([supplierId, ...(previous ? [previous.supplier_id] : [])])].sort((a, b) => a - b);
    const locked = await tx.$queryRaw<{ id: number }[]>(Prisma.sql`SELECT id FROM db_suppliers
      WHERE company_id=${companyId} AND id IN (${Prisma.join(suppliers)}) AND status=1 ORDER BY id FOR UPDATE`);
    if (locked.length !== suppliers.length) reject('SUPPLIER_UNAVAILABLE', 'supplierId');

    if (previous) {
      // The company mutex orders all supported writers. Lock/document recheck also protects against a stale read of metadata.
      const [header] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM db_purchase WHERE id=${previous.id} AND company_id=${companyId} FOR UPDATE`;
      const [revision] = await tx.$queryRaw<{ version: bigint }[]>`SELECT version FROM nx_purchase_document
        WHERE purchase_id=${previous.id} AND company_id=${companyId} FOR UPDATE`;
      if (!header || !revision || Number(revision.version) !== expected) reject('VERSION_CONFLICT');
    }

    const oldLines = previous ? await sourceLines(tx, previous.id) : [];
    if (previous && (!oldLines.length || oldLines.length > 200 || oldLines.some((line) => line.company_id !== companyId ||
      line.purchase_status !== previous.purchase_status || line.purchase_qty <= 0 || line.unit_perpack <= 0 || line.purchase_price === null))) {
      reject('HISTORICAL_RECONCILIATION_REQUIRED');
    }
    let result: Effect;
    if ('input' in command) result = await this.save(tx, context, previous, oldLines, command, digest);
    else if (command.operation === 'payment') result = await this.pay(tx, context, previous!, command);
    else result = await this.reverse(tx, context, previous!, oldLines, command);

    if (result.status === 'Received') for (const supplier of suppliers) await supplierBalance(tx, companyId, supplier);
    const purchaseId = previous?.id ?? result.sourceId;
    const version = Number(previous?.version ?? 0) + 1;
    await tx.$executeRaw`INSERT INTO nx_purchase_event
      (company_id,purchase_id,version,actor_id,operation,previous_event_id,reversal_of,source_table,source_id,reason,snapshot_json,created_at)
      VALUES (${companyId},${purchaseId},${version},${userId},${command.operation},${previous?.last_event_id ?? null},
        ${command.operation === 'cancel' ? previous?.last_event_id ?? null : null},${result.sourceTable},${result.sourceId},
        ${'reason' in command ? command.reason : ''},${JSON.stringify(result.snapshot)},${now})`;
    const eventId = await lastId(tx);
    this.checkpoint?.('audit');
    if (previous) {
      const updated = await tx.$executeRaw`UPDATE nx_purchase_document SET version=${version},state=${result.posting},last_event_id=${eventId}
        WHERE company_id=${companyId} AND purchase_id=${purchaseId} AND version=${expected}`;
      if (updated !== 1) reject('VERSION_CONFLICT');
    } else {
      await tx.$executeRaw`INSERT INTO nx_purchase_document (purchase_id,company_id,version,state,last_event_id)
        VALUES (${purchaseId},${companyId},${version},${result.posting},${eventId})`;
    }
    this.checkpoint?.('revision');
    const reply: PurchaseCommandResult = { purchaseId, code: result.code, version, status: result.status, posting: result.posting,
      eventId, totalSen: result.totalSen, replayed: false };
    await tx.$executeRaw`INSERT INTO nx_purchase_command
      (company_id,command_key,actor_id,operation,request_hash,purchase_id,event_id,result_json,committed_at)
      VALUES (${companyId},${Buffer.from(key)},${userId},${command.operation},${digest},${purchaseId},${eventId},
        ${JSON.stringify({ permissions: slugs, result: reply })},${now})`;
    this.checkpoint?.('command');
    return reply;
  }

  private async save(tx: Db, ctx: Context, previous: Header | null, oldLines: SourceLine[],
    command: Extract<PurchaseCommand, { input: SavePurchase }>, digest: Buffer): Promise<Effect> {
    const input = command.input;
    assertPurchaseTransition(previous?.purchase_status ?? null, input.status, command.operation === 'edit' || command.operation === 'create' ? 'save' : command.operation);
    periodDate(input.purchaseDate, ctx.today, 'purchaseDate');
    if (previous && (returnBit(previous) || money(previous.paid_amount) !== 0)) reject('UNSUPPORTED_POLICY');
    if (previous?.purchase_status === 'Received') {
      const replacementIds = new Set(input.lines.map((line) => line.itemId));
      if (input.purchaseDate !== previous.purchase_date || input.supplierId !== previous.supplier_id ||
          oldLines.some((line) => !replacementIds.has(line.item_id))) reject('UNSUPPORTED_POLICY');
    }
    if (input.status !== 'Received' && (input.initialPayment || input.lines.some((line) => line.sellingPriceUpdate))) reject('UNSUPPORTED_POLICY');
    const ids = [...new Set([...oldLines.map((line) => line.item_id), ...input.lines.map((line) => line.itemId)])].sort((a, b) => a - b);
    const items = await lockItems(tx, ctx.companyId, ids);
    if (input.lines.some((line) => line.unitsPerPack !== items.get(line.itemId)?.unit_perpack)) reject('INVALID_INPUT', 'unitsPerPack');
    const taxRatesBps = await activeTaxRates(tx, input);
    const totals = calculatePurchase(input, { taxRatesBps });
    if (command.operation === 'correct') {
      // A quantity correction must not rewind later changes to the product master.
      // Price, tax and expiry changes on a received document need a separate policy.
      const oldAttributes = oldLines.map((line) => JSON.stringify([
        line.item_id, money(line.price_per_unit), line.unit_perpack, line.tax_id, line.tax_type, line.expiry_date,
      ])).sort();
      const attributes = input.lines.map((line) => JSON.stringify([
        line.itemId, toMinorUnits(line.unitPrice), line.unitsPerPack, line.taxId, line.taxType, line.expiryDate,
      ])).sort();
      if (JSON.stringify(oldAttributes) !== JSON.stringify(attributes) ||
          input.lines.some((line) => line.sellingPriceUpdate)) reject('UNSUPPORTED_POLICY', 'lines');
    }
    const temporary = 'NX-' + digest.toString('hex').slice(0, 40);
    const id = await writeHeader(tx, ctx, input, totals, temporary, 0, previous?.id);
    let code = previous?.purchase_code;
    if (!code) {
      const prefix = ctx.company.purchase_init;
      if (!prefix || prefix.length > 31) reject('NUMBERING_UNAVAILABLE');
      const month = months[Number(ctx.today.slice(5, 7)) - 1];
      code = prefix + month + ctx.today.slice(0, 4) + String(id).padStart(6, '0');
      const clashes = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM db_purchase WHERE company_id=${ctx.companyId} AND purchase_code=${code} AND id<>${id} LIMIT 1`;
      if (clashes.length) reject('NUMBERING_UNAVAILABLE');
      await tx.$executeRaw`UPDATE db_purchase SET purchase_code=${code} WHERE id=${id} AND company_id=${ctx.companyId}`;
    }
    this.checkpoint?.('header');
    await writeLines(tx, id, ctx.companyId, input, totals, items, taxRatesBps);
    this.checkpoint?.('detail');
    const before = previous && { status: previous.purchase_status, lines: oldLines.map((line) => ({ itemId: line.item_id, quantity: line.purchase_qty })) };
    const stock = await postStock(tx, ctx.companyId, items, purchaseStockDeltas(before, { status: input.status, lines: totals.lines }));
    this.checkpoint?.('stock');
    const prices = input.status === 'Received' && command.operation !== 'correct' ? await this.masterEffects(tx, ctx, id, input, totals, items) : [];
    this.checkpoint?.('master');
    let paymentId: number | null = null;
    if (input.initialPayment) {
      paymentId = await recordPayment(tx, ctx, { id, supplierId: input.supplierId, total: totals.totalSen, paid: 0 }, {
        ...input.initialPayment, amountSen: toMinorUnits(input.initialPayment.amount),
      });
      this.checkpoint?.('payment');
    }
    const postedLines = await sourceLines(tx, id);
    return { code, status: input.status, posting: input.status === 'Received' ? 'posted' : 'not-posted',
      totalSen: totals.totalSen, sourceTable: 'db_purchase', sourceId: id, snapshot: {
        before: previous ? { status: previous.purchase_status, totalSen: money(previous.grand_total), lines: oldLines } : null,
        after: { date: input.purchaseDate, status: input.status, totals, lines: postedLines },
        stock, prices, paymentId,
      } };
  }

  private async masterEffects(tx: Db, ctx: Context, purchaseId: number, input: SavePurchase, totals: Totals, items: ReadonlyMap<number, Item>) {
    const byItem = new Map<number, { cost: string; taxId: number; taxType: string; expiry: string | null; selling: string | null }>();
    const calculated = new Map(totals.lines.map((line) => [line.clientLineId, line]));
    for (const line of input.lines) {
      const next = { cost: dbc(calculated.get(line.clientLineId)!.unitPriceSen), taxId: line.taxId,
        taxType: line.taxType, expiry: line.expiryDate, selling: line.sellingPriceUpdate ? dbc(toMinorUnits(line.sellingPriceUpdate.unitPrice)) : null };
      const old = byItem.get(line.itemId);
      if (old && JSON.stringify(old) !== JSON.stringify(next)) reject('UNSUPPORTED_POLICY', 'lines');
      byItem.set(line.itemId, next);
    }
    const newer = await tx.$queryRaw<{ item_id: number }[]>(Prisma.sql`SELECT DISTINCT d.item_id
      FROM db_purchase h JOIN db_purchaseitems d ON d.purchase_id=h.id
      WHERE h.company_id=${ctx.companyId} AND h.purchase_status='Received' AND d.item_id IN (${Prisma.join([...byItem.keys()])})
        AND (h.purchase_date>${input.purchaseDate} OR (h.purchase_date=${input.purchaseDate} AND h.id>${purchaseId}))`);
    if (newer.length) reject('UNSUPPORTED_POLICY', 'purchaseDate');
    const cases = [...byItem];
    const value = (field: 'cost' | 'taxId' | 'taxType' | 'expiry' | 'selling' | 'expire') =>
      Prisma.sql`CASE id ${Prisma.join(cases.map(([id, next]) =>
        Prisma.sql`WHEN ${id} THEN ${field === 'expire' ? Number(next.expiry !== null) : next[field]}`), ' ')} END`;
    await tx.$executeRaw(Prisma.sql`UPDATE db_items SET price=${value('cost')},purchase_price=${value('cost')},
      sales_price=COALESCE(${value('selling')},sales_price),tax_id=${value('taxId')},tax_type=${value('taxType')},
      expire_date=${value('expiry')},expire=${value('expire')}
      WHERE company_id=${ctx.companyId} AND status_so=0 AND id IN (${Prisma.join(cases.map(([id]) => id))})`);
    const effects = cases.map(([id, next]) => {
      const before = items.get(id)!;
      return { itemId: id, before: { cost: before.purchase_price, price: before.price,
        selling: before.sales_price, taxId: before.tax_id, taxType: before.tax_type, expiry: before.expire_date }, after: next };
    });
    return effects;
  }

  private async pay(tx: Db, ctx: Context, header: Header, command: Extract<PurchaseCommand, { operation: 'payment' }>): Promise<Effect> {
    if (header.purchase_status !== 'Received') reject('INVALID_TRANSITION');
    const total = money(header.grand_total);
    const paid = money(header.paid_amount);
    const paymentId = await recordPayment(tx, ctx, { id: header.id, supplierId: header.supplier_id, total, paid }, command);
    this.checkpoint?.('payment');
    return { code: header.purchase_code, status: header.purchase_status, posting: 'posted', totalSen: total,
      sourceTable: 'db_purchasepayments', sourceId: paymentId,
      snapshot: { paidBeforeSen: paid, paidAfterSen: paid + command.amountSen, paymentId, method: command.method, date: command.date } };
  }

  private async reverse(tx: Db, ctx: Context, header: Header, lines: SourceLine[],
    command: Extract<PurchaseCommand, { operation: 'return' | 'cancel' }>): Promise<Effect> {
    periodDate(command.date, ctx.today, 'date');
    if (command.date < header.purchase_date) reject('INVALID_INPUT', 'date');
    const total = money(header.grand_total);
    if (header.purchase_status !== 'Received') {
      if (command.operation !== 'cancel' || money(header.paid_amount) !== 0) reject('INVALID_TRANSITION');
      return { code: header.purchase_code, status: header.purchase_status, posting: 'reversed', totalSen: total,
        sourceTable: 'db_purchase', sourceId: header.id, snapshot: { stock: [], previousStatus: header.purchase_status } };
    }
    // Restrict the fixture path to unencumbered, fully attributable amounts.
    // Legacy netting for payment reversals or taxed/discounted credits needs its own approved policy.
    if (money(header.paid_amount) !== 0 || money(header.round_off) !== 0 || money(header.tot_discount_to_all_amt) !== 0 ||
      money(header.other_charges_amt) !== 0 || (command.operation === 'cancel' && returnBit(header))) reject('UNSUPPORTED_POLICY');
    const histories = await tx.$queryRaw<{ snapshot_json: string }[]>`SELECT snapshot_json FROM nx_purchase_event
      WHERE company_id=${ctx.companyId} AND purchase_id=${header.id} AND operation='return' ORDER BY version`;
    const existing = await tx.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM db_purchasereturn WHERE purchase_id=${header.id}`;
    if (Number(existing[0]?.n) !== histories.length) reject('HISTORICAL_RECONCILIATION_REQUIRED');
    const already = new Map<number, number>();
    for (const event of histories) {
      const { returnLines } = JSON.parse(event.snapshot_json) as { returnLines: { lineId: number; quantity: number }[] };
      for (const line of returnLines) already.set(line.lineId, (already.get(line.lineId) ?? 0) + line.quantity);
    }
    const source = new Map(lines.map((line) => [line.id, line]));
    const requested = command.operation === 'return' ? command.lines : lines.map((line) => ({ lineId: line.id, quantity: line.purchase_qty }));
    const returnLines = requested.map(({ lineId, quantity }) => {
      const line = source.get(lineId);
      if (!line || quantity > line.purchase_qty - (already.get(lineId) ?? 0)) reject('RETURN_QUANTITY_EXCEEDED', 'lines');
      const unitSen = money(line.price_per_unit);
      const totalSen = unitSen * quantity;
      if (!Number.isSafeInteger(totalSen) || unitSen % 100 !== 0 || (line.tax_amt && money(line.tax_amt) !== 0) ||
        (line.discount_amt && money(line.discount_amt) !== 0) || !line.total_cost || money(line.total_cost) !== unitSen * line.purchase_qty) reject('UNSUPPORTED_POLICY');
      return { lineId, itemId: line.item_id, quantity, unitSen, totalSen, taxId: line.tax_id, taxType: line.tax_type ?? 'Inclusive' };
    });
    const returnTotal = returnLines.reduce((sum, line) => sum + line.totalSen, 0);
    if (!Number.isSafeInteger(returnTotal) || returnTotal > total || (command.operation === 'cancel' && returnTotal !== total)) reject('UNSUPPORTED_POLICY');
    const byItem = new Map<number, number>();
    for (const line of returnLines) byItem.set(line.itemId, (byItem.get(line.itemId) ?? 0) - line.quantity);
    const items = await lockItems(tx, ctx.companyId, [...byItem.keys()].sort((a, b) => a - b));
    const prefix = ctx.company.purchase_return_init;
    if (!prefix || prefix.length > 31) reject('NUMBERING_UNAVAILABLE');
    const amount = dbc(returnTotal);
    await tx.$executeRaw`INSERT INTO db_purchasereturn
      (purchase_id,return_code,reference_no,return_date,return_status,supplier_id,subtotal,grand_total,return_note,created_date,
      created_by,system_ip,system_name,status,profit_margin_per,unit_sales_price,payment_status,paid_amount,company_id,konsinyasi)
      VALUES (${header.id},'',${header.purchase_code},${command.date},'Return',${header.supplier_id},${amount},${amount},${command.reason},
      ${ctx.today},${ctx.username},'','Next.js Pembelian','1',0,0,${returnTotal === 0 ? 'Paid' : 'Unpaid'},0,${ctx.companyId},0)`;
    const returnId = await lastId(tx);
    await tx.$executeRaw`UPDATE db_purchasereturn SET return_code=${prefix + String(returnId).padStart(4, '0')} WHERE id=${returnId} AND company_id=${ctx.companyId}`;
    this.checkpoint?.('header');
    const values = returnLines.map((line) => Prisma.sql`(${returnId},${header.id},${header.purchase_code},${command.date},'Return',${header.supplier_id},
      0,0,0,0,0,0,${amount},0,${amount},${command.reason},${line.itemId},${line.quantity},${dbc(line.unitSen)},${line.taxId},
      0,${line.taxType},0,0,${dbc(line.totalSen)},${dbc(line.totalSen)},1,${ctx.companyId},'Produk Jadi')`);
    await tx.$executeRaw(Prisma.sql`INSERT INTO db_purchaseitemsreturn
      (return_id,purchase_id,reference_no,return_date,return_status,supplier_id,other_charges_input,other_charges_tax_id,other_charges_amt,
      discount_to_all_input,discount_to_all_type,tot_discount_to_all_amt,subtotal,round_off,grand_total,return_note,item_id,return_qty,
      price_per_unit,tax_id,tax_amt,tax_type,unit_discount_per,discount_amt,unit_total_cost,total_cost,status,company_id,item_type)
      VALUES ${Prisma.join(values)}`);
    this.checkpoint?.('detail');
    const stock = await postStock(tx, ctx.companyId, items, [...byItem].map(([itemId, delta]) => ({ itemId, delta })));
    this.checkpoint?.('stock');
    await updateBalance(tx, ctx.companyId, header.id, total - returnTotal, 0);
    await tx.$executeRaw`UPDATE db_purchase SET return_bit='1',tgl_retur=${command.date} WHERE id=${header.id} AND company_id=${ctx.companyId}`;
    await tx.$executeRaw`UPDATE db_suppliers s SET purchase_return_due=(
      SELECT COALESCE(SUM(r.grand_total-r.paid_amount),0) FROM db_purchasereturn r WHERE r.supplier_id=s.id AND r.company_id=s.company_id)
      WHERE s.id=${header.supplier_id} AND s.company_id=${ctx.companyId}`;
    return { code: header.purchase_code, status: header.purchase_status, posting: command.operation === 'cancel' ? 'reversed' : 'posted',
      totalSen: total - returnTotal, sourceTable: 'db_purchasereturn', sourceId: returnId,
      snapshot: { returnId, returnLines, returnTotalSen: returnTotal, beforeTotalSen: total, afterTotalSen: total - returnTotal, stock } };
  }
}

