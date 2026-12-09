import { writeFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import mysql from 'mysql2/promise';

const keyFields = ['purchaseId', 'lineId', 'itemId', 'paymentId', 'returnId', 'supplierId', 'projectionId'];
const checks = [
  ['A-01', 'orphan_purchase_line', `
    SELECT l.id lineId, l.purchase_id purchaseId, l.item_id itemId
    FROM db_purchaseitems l LEFT JOIN db_purchase p ON p.id=l.purchase_id
    WHERE p.id IS NULL ORDER BY l.id`],
  ['A-02', 'orphan_product', `
    SELECT l.id lineId, l.purchase_id purchaseId, l.item_id itemId
    FROM db_purchaseitems l LEFT JOIN db_items i ON i.id=l.item_id
    WHERE i.id IS NULL ORDER BY l.id`],
  ['A-03', 'header_without_lines', `
    SELECT p.id purchaseId, p.supplier_id supplierId, p.purchase_status='Received' AS received
    FROM db_purchase p WHERE NOT EXISTS (SELECT 1 FROM db_purchaseitems l WHERE l.purchase_id=p.id)
    ORDER BY p.id`],
  ['A-04', 'invalid_line_fields', `
    SELECT l.id lineId, l.purchase_id purchaseId, l.item_id itemId, l.purchase_qty quantity,
           l.unit_perpack packFactor, CAST(l.purchase_price AS DECIMAL(30,2)) purchasePrice,
           CAST(l.price_per_unit AS DECIMAL(30,2)) pricePerUnit
    FROM db_purchaseitems l
    WHERE l.purchase_qty<=0 OR l.unit_perpack<=0 OR l.purchase_price IS NULL
       OR l.purchase_price<0 OR l.price_per_unit<0 ORDER BY l.id`],
  ['A-05', 'line_header_status_mismatch', `
    SELECT l.id lineId, p.id purchaseId, l.item_id itemId,
           IF(l.purchase_status IN ('Received','Ordered','Pending'), l.purchase_status, 'other') lineStatus,
           IF(p.purchase_status IN ('Received','Ordered','Pending'), p.purchase_status, 'other') headerStatus
    FROM db_purchaseitems l JOIN db_purchase p ON p.id=l.purchase_id
    WHERE l.purchase_status<>p.purchase_status ORDER BY l.id`],
  ['A-06', 'negative_header_total', `
    SELECT p.id purchaseId, p.supplier_id supplierId, CAST(p.grand_total AS DECIMAL(30,2)) grandTotal
    FROM db_purchase p WHERE p.grand_total<0 ORDER BY p.id`],
  ['A-07', 'recent_subtotal_difference', `
    SELECT p.id purchaseId, p.supplier_id supplierId, CAST(p.subtotal AS DECIMAL(30,2)) storedSubtotal,
           CAST(IF(l.knownCount=l.lineCount, l.lineSubtotal, NULL) AS DECIMAL(30,2)) lineSubtotal,
           CAST(l.lineSubtotal AS DECIMAL(30,2)) knownLineSubtotal
    FROM (SELECT id,supplier_id,subtotal FROM db_purchase ORDER BY id DESC LIMIT 100) p
    LEFT JOIN (SELECT purchase_id,COUNT(*) lineCount,COUNT(total_cost) knownCount,SUM(total_cost) lineSubtotal
               FROM db_purchaseitems GROUP BY purchase_id) l ON l.purchase_id=p.id
    WHERE ABS(p.subtotal-COALESCE(l.lineSubtotal,0))>0.009 ORDER BY p.id`],
  ['A-08', 'returned_quantity_over_purchased', `
    SELECT r.purchaseId, r.itemId, r.returnedQuantity, p.purchasedQuantity
    FROM (SELECT l.purchase_id purchaseId,l.item_id itemId,SUM(l.return_qty) returnedQuantity
          FROM db_purchaseitemsreturn l JOIN db_purchasereturn h ON h.id=l.return_id
          GROUP BY l.purchase_id,l.item_id) r
    JOIN (SELECT purchase_id purchaseId,item_id itemId,SUM(purchase_qty) purchasedQuantity
          FROM db_purchaseitems GROUP BY purchase_id,item_id) p USING (purchaseId,itemId)
    WHERE r.returnedQuantity>p.purchasedQuantity ORDER BY r.purchaseId,r.itemId`],
  ['PAYMENT', 'header_paid_source_difference', `
    SELECT p.id purchaseId, p.supplier_id supplierId,
           CAST(p.paid_amount AS DECIMAL(30,2)) storedPaid, COALESCE(x.paid,0) postedPayments
    FROM db_purchase p
    LEFT JOIN (SELECT purchase_id, SUM(payment) paid FROM db_purchasepayments GROUP BY purchase_id) x ON x.purchase_id=p.id
    WHERE ABS(p.paid_amount-COALESCE(x.paid,0))>0.009 ORDER BY p.id`],
  ['PAYMENT', 'orphan_payment', `
    SELECT x.id paymentId,x.purchase_id purchaseId,x.payment postedPayment
    FROM db_purchasepayments x LEFT JOIN db_purchase p ON p.id=x.purchase_id
    WHERE p.id IS NULL ORDER BY x.id`],
  ['PAYMENT', 'return_paid_source_difference', `
    SELECT r.purchase_id purchaseId,r.id returnId,r.supplier_id supplierId,r.paid_amount storedPaid,
           COALESCE(x.paid,0) postedPayments
    FROM db_purchasereturn r
    LEFT JOIN (SELECT return_id,SUM(payment) paid FROM db_purchasepaymentsreturn GROUP BY return_id) x ON x.return_id=r.id
    WHERE ABS(r.paid_amount-COALESCE(x.paid,0))>0.009 ORDER BY r.id`],
  ['RETURN', 'orphan_return_line', `
    SELECT l.id lineId,l.return_id returnId,l.purchase_id purchaseId,l.item_id itemId,l.return_qty returnQuantity
    FROM db_purchaseitemsreturn l LEFT JOIN db_purchasereturn h ON h.id=l.return_id
    WHERE h.id IS NULL ORDER BY l.id`],
  ['RETURN', 'return_netting_unverified', `
    SELECT p.id purchaseId,p.supplier_id supplierId,CAST(p.grand_total AS DECIMAL(30,2)) storedGrandTotal,
           r.returnTotal,NULL originalGross
    FROM db_purchase p JOIN (SELECT purchase_id,SUM(grand_total) returnTotal FROM db_purchasereturn
                            GROUP BY purchase_id) r ON r.purchase_id=p.id ORDER BY p.id`],
  ['SUPPLIER', 'supplier_due_projection_difference', `
    SELECT s.id supplierId, CAST(s.purchase_due AS DECIMAL(30,2)) storedPurchaseDue,
           CAST(s.purchase_return_due AS DECIMAL(30,2)) storedReturnDue,
           COALESCE(p.due,0) recomputedPurchaseDue, COALESCE(r.due,0) recomputedReturnDue
    FROM db_suppliers s
    LEFT JOIN (SELECT supplier_id,SUM(CAST(grand_total AS DECIMAL(30,2))-CAST(paid_amount AS DECIMAL(30,2))) due
               FROM db_purchase WHERE purchase_status='Received' GROUP BY supplier_id) p ON p.supplier_id=s.id
    LEFT JOIN (SELECT supplier_id,SUM(grand_total-paid_amount) due
               FROM db_purchasereturn GROUP BY supplier_id) r ON r.supplier_id=s.id
    WHERE ABS(s.purchase_due-COALESCE(p.due,0))>0.009
       OR ABS(s.purchase_return_due-COALESCE(r.due,0))>0.009 ORDER BY s.id`],
  ['SUPPLIER', 'supplier_payment_projection_difference', `
    SELECT s.id supplierId,p.paid storedPaid,x.paid postedPayments
    FROM db_suppliers s
    LEFT JOIN (SELECT supplier_id,SUM(payment) paid FROM db_supplier_payments GROUP BY supplier_id) p ON p.supplier_id=s.id
    LEFT JOIN (SELECT h.supplier_id,SUM(l.payment) paid FROM db_purchasepayments l JOIN db_purchase h ON h.id=l.purchase_id
               GROUP BY h.supplier_id) x ON x.supplier_id=s.id
    WHERE ABS(COALESCE(p.paid,0)-COALESCE(x.paid,0))>0.009 ORDER BY s.id`],
  ['PRICE', 'latest_received_cost_requires_review', `
    WITH ranked AS (
      SELECT l.item_id,p.id purchaseId,p.purchase_date purchaseDate,l.purchase_price,
             DENSE_RANK() OVER (PARTITION BY l.item_id ORDER BY p.purchase_date DESC) dateRank
      FROM db_purchaseitems l JOIN db_purchase p ON p.id=l.purchase_id
      WHERE p.purchase_status='Received'
    ), recent AS (
      SELECT item_id, MAX(purchaseDate) purchaseDate,COUNT(*) latestLineCount,
             IF(COUNT(DISTINCT purchaseId)=1,MIN(purchaseId),NULL) purchaseId,
             IF(COUNT(DISTINCT purchase_price)=1 AND COUNT(*)=COUNT(purchase_price),
                MIN(purchase_price),NULL) latestReceivedCost
      FROM ranked WHERE dateRank=1 GROUP BY item_id
    )
    SELECT i.id itemId,r.purchaseId,r.purchaseDate,r.latestLineCount,
           CAST(i.purchase_price AS DECIMAL(30,2)) storedCost,
           CAST(r.latestReceivedCost AS DECIMAL(30,2)) latestReceivedCost
    FROM db_items i JOIN recent r ON r.item_id=i.id
    WHERE r.latestReceivedCost IS NULL OR ABS(i.purchase_price-r.latestReceivedCost)>0.009 ORDER BY i.id`],
  ['STOCK', 'products_mapping_multiple_owners', `
    WITH duplicate_codes AS (
      SELECT company_id,CONVERT(custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci code,COUNT(*) itemMatches
      FROM db_items GROUP BY company_id,code HAVING COUNT(*)>1
    ), mapped AS (
      SELECT d.company_id,d.code,d.itemMatches,COUNT(p.id) productMatches,
             IF(COUNT(p.id)=1,MIN(p.id),NULL) projectionId
      FROM duplicate_codes d JOIN products p ON p.user_id=d.company_id AND p.code=d.code
      GROUP BY d.company_id,d.code,d.itemMatches
    )
    SELECT i.id itemId,m.projectionId,m.itemMatches,m.productMatches
    FROM mapped m JOIN db_items i ON i.company_id=m.company_id
      AND CONVERT(i.custom_barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci=m.code
    ORDER BY i.id`],
];

// These aggregates mirror Pos_model::update_items_quantity, including the absence of
// child status, company or return-status restrictions and the year test on the parent.
const stockQuery = `
  WITH entries AS (
    SELECT item_id,SUM(qty) qty FROM db_stockentry WHERE status=1 GROUP BY item_id
  ), receipts AS (
    SELECT l.item_id,SUM(l.purchase_qty) qty FROM db_purchaseitems l JOIN db_purchase p ON p.id=l.purchase_id
    WHERE YEAR(p.purchase_date)>=2025 AND p.purchase_status='Received' GROUP BY l.item_id
  ), returns_in AS (
    SELECT l.item_id,SUM(l.return_qty) qty FROM db_salesitemsreturn l JOIN db_salesreturn p ON p.id=l.return_id
    WHERE YEAR(p.return_date)>=2025 GROUP BY l.item_id
  ), returns_out AS (
    SELECT l.item_id,SUM(l.return_qty) qty FROM db_purchaseitemsreturn l JOIN db_purchasereturn p ON p.id=l.return_id
    WHERE YEAR(p.return_date)>=2025 GROUP BY l.item_id
  ), sales AS (
    SELECT l.item_id,SUM(l.sales_qty) qty FROM db_salesitems l JOIN db_sales p ON p.id=l.sales_id
    WHERE YEAR(p.sales_date)>=2025 AND p.sales_status='Final' GROUP BY l.item_id
  ), ledger AS (
    SELECT i.id itemId,i.company_id companyId,i.custom_barcode barcode,i.stock,
           COALESCE(e.qty,0) stockEntries,COALESCE(p.qty,0) receivedPurchases,
           COALESCE(r.qty,0) salesReturns,COALESCE(o.qty,0) supplierReturns,COALESCE(s.qty,0) finalSales
    FROM db_items i LEFT JOIN entries e ON e.item_id=i.id LEFT JOIN receipts p ON p.item_id=i.id
    LEFT JOIN returns_in r ON r.item_id=i.id LEFT JOIN returns_out o ON o.item_id=i.id LEFT JOIN sales s ON s.item_id=i.id
  ), computed AS (
    SELECT l.*,l.stockEntries+l.receivedPurchases+l.salesReturns-l.supplierReturns-l.finalSales ledgerStock
    FROM ledger l
  ), projection AS (
    SELECT user_id,code,COUNT(*) matches,
           IF(COUNT(*)=1,MIN(id),NULL) projectionId,IF(COUNT(*)=1,MIN(current_stock),NULL) projectionStock
    FROM products WHERE code IS NOT NULL GROUP BY user_id,code
  )
  SELECT c.itemId,c.stock,c.ledgerStock,c.stockEntries,c.receivedPurchases,c.salesReturns,c.supplierReturns,c.finalSales,
         p.matches,p.projectionId,p.projectionStock
  FROM computed c LEFT JOIN projection p
    ON p.user_id=c.companyId AND p.code=CONVERT(c.barcode USING utf8mb4) COLLATE utf8mb4_unicode_ci
  WHERE c.stock<>c.ledgerStock OR p.matches>1 OR (p.matches=1 AND NOT (p.projectionStock <=> c.ledgerStock))
  ORDER BY c.itemId`;

function candidate(code, reason, row, observed = {}, readers = ['purchase history', 'legacy purchase or supplier reports']) {
  const old = { ...row };
  const keys = {};
  for (const key of keyFields) {
    if (old[key] != null) keys[key] = old[key];
    delete old[key];
  }
  for (const [key, value] of Object.entries(old)) {
    if (/^(lineSubtotal|knownLineSubtotal|postedPayments|returnTotal|originalGross|recomputed.*|latestReceivedCost|returnedQuantity|purchasedQuantity)$/.test(key)) {
      observed[key] = value;
      delete old[key];
    }
  }
  return { code, reason, keys, old, observed, proposed: null, sourceRecoveryProof: null,
    stockDelta: null, payableDelta: null, affectedReaders: readers, rollbackAction: null };
}

async function readSnapshot(connection, database, server) {
  const [[identity]] = await connection.query('SELECT DATABASE() AS db, @@hostname AS server, VERSION() AS version');
  if (identity.db !== database || identity.server !== server || !identity.version.includes('MariaDB')) {
    throw new Error('PURCHASE_RECONCILE_TARGET');
  }
  const [grants] = await connection.query('SHOW GRANTS');
  if (!grants.every((row) => /^GRANT (?:USAGE ON \*\.\*|SELECT(?: \([^)]+\))? ON .+?) TO /i.test(Object.values(row)[0])
      && !/\bWITH GRANT OPTION\b/i.test(Object.values(row)[0]))) {
    throw new Error('PURCHASE_RECONCILE_READ_ACCOUNT');
  }
  await connection.query('SET SESSION max_statement_time=30');
  await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  await connection.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  try {
    const [[stamp]] = await connection.query('SELECT UTC_TIMESTAMP(6) AS asOfUtc');
    const [[meta]] = await connection.query(`
      SELECT COUNT(*) available FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name='nx_purchase_document'`);
    const [[{ unversionedPurchases }]] = await connection.query(Number(meta.available) ? `
      SELECT COUNT(*) unversionedPurchases FROM db_purchase p LEFT JOIN nx_purchase_document d
      ON d.purchase_id=p.id AND d.company_id=p.company_id WHERE d.purchase_id IS NULL`
      : 'SELECT COUNT(*) unversionedPurchases FROM db_purchase');
    const candidates = [];
    for (const [code, reason, sql] of checks) {
      const [rows] = await connection.query(sql);
      for (const row of rows) candidates.push(candidate(code, reason, row));
    }
    const [stock] = await connection.query(stockQuery);
    for (const row of stock) {
      const { itemId, stock, projectionId, projectionStock, matches, ...observed } = row;
      if (String(stock) !== observed.ledgerStock) {
        candidates.push(candidate('STOCK', 'stock_cache_difference', { itemId, stock }, observed,
          ['legacy POS stock recompute', 'POS stock lookup', 'inventory stock lookup']));
      }
      if (Number(matches) > 1) {
        candidates.push(candidate('STOCK', 'products_mapping_ambiguous', { itemId },
          { productMatches: matches },
          ['legacy POS stock recompute', 'mobile products']));
      } else if (Number(matches) === 1 && String(projectionStock) !== observed.ledgerStock) {
        candidates.push(candidate('STOCK', 'products_stock_difference', { itemId, projectionId, stock: projectionStock },
          { ledgerStock: observed.ledgerStock }, ['legacy POS stock recompute', 'mobile products']));
      }
    }
    const byKey = new Map();
    for (const [index, entry] of candidates.entries()) {
      entry.id = index + 1;
      for (const [field, value] of Object.entries(entry.keys)) {
        const key = `${field}:${value}`;
        const ids = byKey.get(key) ?? [];
        ids.push(entry.id);
        byKey.set(key, ids);
      }
    }
    const overlap = [...byKey].filter(([, ids]) => ids.length > 1).map(([key, candidateIds]) => ({ key, candidateIds }));
    return { schema: database, server, serverVersion: identity.version, asOfUtc: stamp.asOfUtc,
      unversionedPurchases: Number(unversionedPurchases), candidates, overlap };
  } finally {
    await connection.rollback();
  }
}

async function run() {
  const { values } = parseArgs({ options: { output: { type: 'string' }, server: { type: 'string' }, watermark: { type: 'string' } } });
  if (!values.output || !isAbsolute(values.output) || !/^[a-z0-9-]{1,64}$/i.test(values.server ?? '')
      || !/^[a-z0-9_.:-]{1,128}$/i.test(values.watermark ?? '')) throw new Error('PURCHASE_RECONCILE_ARGUMENTS');

  let url;
  try { url = new URL(process.env.PURCHASE_RECONCILE_URL); } catch { throw new Error('PURCHASE_RECONCILE_TARGET'); }
  const database = url.pathname.slice(1);
  if (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || !url.port
      || !url.username || !url.password || url.search || url.hash
      || !/^kkisi_purchase_(?:staging|reconcile(?:_[a-z0-9_]{1,25})?)$/.test(database)) {
    throw new Error('PURCHASE_RECONCILE_TARGET');
  }
  const connection = await mysql.createConnection({
    host: url.hostname, port: Number(url.port), database, user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password), connectTimeout: 5_000, dateStrings: true,
    supportBigNumbers: true, bigNumberStrings: true,
    multipleStatements: false,
  });
  try {
    const report = await readSnapshot(connection, database, values.server);
    await writeFile(values.output, JSON.stringify({ watermark: values.watermark, ...report }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    process.stdout.write(`Purchase reconciliation wrote ${report.candidates.length} private candidates.\n`);
  } finally {
    await connection.end();
  }
}

run().catch((error) => {
  // Database errors can contain SQL and historical values; emit a categorical code only.
  const curated = /^PURCHASE_RECONCILE_[A-Z_]+$/.test(error.message) ? error.message
    : error.code ?? (Number.isInteger(error.errno) ? `PURCHASE_RECONCILE_SQL_${error.errno}` : null);
  process.stderr.write(`${/^[A-Z0-9_]+$/.test(curated ?? '') ? curated : 'PURCHASE_RECONCILE_FAILED'}\n`);
  process.exitCode = 1;
});
