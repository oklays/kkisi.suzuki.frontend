import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { deployedNavigation } from '../src/features/console/navigation.ts';
import { purchaseModuleEnabled } from '../src/features/purchase/flags.ts';
import { handlePurchaseCommand, handlePurchaseCommandResult } from '../src/infrastructure/purchase/command-handlers.ts';
import { handlePurchaseDocument } from '../src/infrastructure/purchase/documents.ts';
import {
  handlePurchaseDetail, handlePurchaseList, handlePurchaseLookups, handlePurchasePayments, handlePurchaseReport,
  handlePurchaseReturnDetail, handlePurchaseReturns,
} from '../src/infrastructure/purchase/read-handlers.ts';
import { handlePurchaseReportExport } from '../src/infrastructure/purchase/report-export.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
// Any access to the services means the handler reached the session or database layer.
const untouchable = new Proxy({}, { get(_, key) { throw new Error(`services.${String(key)} accessed with the module disabled`); } });
const never = () => { throw new Error('repository factory called with the module disabled'); };
const request = (path, init) => new Request(`http://127.0.0.1${path}`, init);

test('the Pembelian flag is off unless exactly "true"', () => {
  for (const value of [undefined, '', '1', 'TRUE', 'yes']) assert.equal(purchaseModuleEnabled({ PURCHASE_MODULE_ENABLED: value }), false);
  assert.equal(purchaseModuleEnabled({ PURCHASE_MODULE_ENABLED: 'true' }), true);
});

test('with the flag off the console hides both Pembelian entries', () => {
  const ids = (nav) => nav.map((entry) => entry.id);
  assert.ok(!ids(deployedNavigation(true, true)).includes('toko-purchase'));
  assert.ok(!ids(deployedNavigation(true, true)).includes('toko-purchase-report'));
  assert.ok(ids(deployedNavigation(true, true, true)).includes('toko-purchase'));
  assert.ok(ids(deployedNavigation(true, true, true)).includes('toko-purchase-report'));
});

test('with the flag off every purchase API answers 404 before reading a session or the database', async () => {
  delete process.env.PURCHASE_MODULE_ENABLED;
  const responses = await Promise.all([
    handlePurchaseList(untouchable, request('/api/purchase'), never),
    handlePurchaseReport(untouchable, request('/api/purchase/report'), never),
    handlePurchaseReportExport(untouchable, request('/api/purchase/report/export'), never),
    handlePurchaseDetail(untouchable, request('/api/purchase/1'), '1', never),
    handlePurchaseLookups(untouchable, request('/api/purchase/lookups?type=supplier&q=a'), never),
    handlePurchasePayments(untouchable, request('/api/purchase/1/payments'), '1', never),
    handlePurchaseReturns(untouchable, request('/api/purchase/1/returns'), '1', never),
    handlePurchaseReturnDetail(untouchable, request('/api/purchase/1/returns/1'), '1', '1', never),
    handlePurchaseDocument(untouchable, request('/api/purchase/1/documents'), '1'),
    handlePurchaseCommand(untouchable, request('/api/purchase/commands', { method: 'POST', body: '{}' }), never),
    handlePurchaseCommandResult(untouchable, request('/api/purchase/commands/fixture-0001'), 'fixture-0001', never),
  ]);
  for (const response of responses) {
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'NOT_FOUND' });
  }
});

test('the purchase layout checks both release flags before rendering the console shell', () => {
  const layout = read('src/app/purchase/layout.tsx');
  const flags = layout.indexOf('if (!consoleEnabled() || !purchaseModuleEnabled()) notFound();');
  assert.ok(flags > 0 && flags < layout.indexOf('<ConsolePageFrame'));
  for (const file of ['src/app/console/layout.tsx', 'src/app/console/page.tsx', 'src/components/console/ConsolePageFrame.tsx']) {
    assert.match(read(file), /deployedNavigation\(publicSavingsConsoleEnabled\(\), kosipaWriteGrantsEnabled\(\), purchaseModuleEnabled\(\)\)/, file);
  }
});
