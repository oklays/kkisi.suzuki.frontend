import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/purchase-reconcile-readonly.mjs', import.meta.url));

test('refuses a DSN outside an attested isolated schema before opening a connection', () => {
  const run = spawnSync(process.execPath, [script, '--output', '/unused', '--server', 'isolated', '--watermark', 'test'], {
    encoding: 'utf8',
    env: { ...process.env, PURCHASE_RECONCILE_URL: 'mysql://test:test@127.0.0.1:3306/kkisi_staging' },
  });
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^PURCHASE_RECONCILE_TARGET\n$/);
});

test('isolated snapshot produces private, overlapping findings without filling unknown values', {
  skip: !process.env.PURCHASE_RECONCILE_URL || !process.env.PURCHASE_RECONCILE_FIXTURE_HOST,
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'purchase-reconcile-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const output = join(dir, 'findings.json');
  const args = [script, '--output', output, '--server', process.env.PURCHASE_RECONCILE_FIXTURE_HOST, '--watermark', 'synthetic-v1'];
  const run = spawnSync(process.execPath, args, { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(statSync(output).mode & 0o777, 0o600);
  const raw = readFileSync(output, 'utf8');
  const report = JSON.parse(raw);
  assert.doesNotMatch(raw, /Synthetic (Supplier|Physical)|FIX-BC1|mysql:\/\//);
  assert.equal(report.watermark, 'synthetic-v1');
  assert.equal(report.unversionedPurchases, 4);

  for (const code of ['A-01', 'A-02', 'A-03', 'A-04', 'A-05', 'A-06', 'A-07', 'A-08']) {
    assert.ok(report.candidates.some((candidate) => candidate.code === code), code);
  }
  const mismatch = report.candidates.find((candidate) => candidate.reason === 'stock_cache_difference');
  assert.deepEqual(mismatch.old, { stock: 100 });
  assert.deepEqual(mismatch.observed, {
    ledgerStock: '92', stockEntries: '98', receivedPurchases: '10', salesReturns: '3', supplierReturns: '11', finalSales: '8',
  });
  const projection = report.candidates.find((candidate) => candidate.reason === 'products_stock_difference');
  assert.equal(projection.old.stock, null);
  assert.equal(projection.observed.ledgerStock, '92');
  const subtotal = report.candidates.find((candidate) => candidate.code === 'A-07' && candidate.keys.purchaseId === 60001);
  assert.equal(subtotal.observed.lineSubtotal, null);
  const netting = report.candidates.find((candidate) => candidate.reason === 'return_netting_unverified');
  assert.equal(netting.observed.originalGross, null);
  assert.ok(report.overlap.find((entry) => entry.key === 'purchaseId:60001').candidateIds.length >= 4);
  assert.ok(report.candidates.every((entry) => entry.proposed === null && entry.sourceRecoveryProof === null));
  assert.equal(spawnSync(process.execPath, args, { encoding: 'utf8' }).status, 1);
  assert.equal(readFileSync(output, 'utf8'), raw);
});
