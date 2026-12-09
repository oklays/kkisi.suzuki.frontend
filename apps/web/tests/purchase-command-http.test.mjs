import assert from 'node:assert/strict';
import test from 'node:test';
import { handleLogin } from '../src/infrastructure/auth/handlers/login.ts';
import { handlePurchaseCommand, handlePurchaseCommandResult } from '../src/infrastructure/purchase/command-handlers.ts';
import { bodyOf, cookieOf, makeRequest, makeWorld } from './helpers/auth-fakes.mjs';

// The module release flag defaults off; purchase-module-flag.test.mjs covers the disabled behavior.
process.env.PURCHASE_MODULE_ENABLED = 'true';

async function actor() {
  const world = makeWorld();
  world.addUser({ id: 4, username: 'synthetic', roleId: 4 });
  for (const permission of ['purchase_view', 'purchase_add', 'purchase_edit']) world.data.permissions.add('4:' + permission);
  const login = await handleLogin(world.services, makeRequest('/api/auth/login', {
    method: 'POST', body: { username: 'synthetic', password: 'Pw-Synthetic-1' },
  }));
  assert.equal(login.status, 200);
  return { world, cookie: cookieOf(login), token: (await bodyOf(login)).csrfToken };
}

const body = {
  operation: 'create', input: {
    commandKey: 'fixture-0001', purchaseDate: '2026-12-09', supplierId: 1, referenceNo: '',
    status: 'Received', kind: 'Reguler', terms: 'Cash', dueDate: null, note: '', supplierTaxInvoice: false,
    headerDiscount: { kind: 'fixed', value: '0.00' }, headerCharges: { amount: '0.00', taxId: null },
    lines: [{ clientLineId: 'line-1', itemId: 1, quantity: 1, unitsPerPack: 5, unitPrice: '1000.00',
      discount: { kind: 'fixed', value: '0.00' }, taxType: 'Inclusive', taxId: 1, expiryDate: null }],
  },
};
const result = { purchaseId: 1, code: 'FIXTURE', version: 1, status: 'Received', posting: 'posted', eventId: 1, totalSen: 100000, replayed: false };

test('purchase mutation requires session, CSRF, scoped server actor and each operation permission', async () => {
  const { world, cookie, token } = await actor();
  let calls = 0;
  const post = (options = {}) => handlePurchaseCommand(world.services, makeRequest('/api/purchase/commands', { cookie, token, body, method: 'POST', ...options }), () => ({
    async execute(ctx, command) {
      calls++;
      assert.equal(ctx.companyId, 1);
      assert.equal(ctx.userId, 4);
      assert.equal(command.input.lines[0].quantity, 1);
      return result;
    },
  }));
  assert.equal((await post({ cookie: undefined })).status, 401);
  assert.equal((await post({ token: null })).status, 403);
  assert.equal((await post({ body: { ...body, companyId: 2 } })).status, 400);
  world.data.permissions.delete('4:purchase_edit');
  assert.equal((await post()).status, 403);
  assert.equal(calls, 0);
  world.data.permissions.add('4:purchase_edit');
  const response = await post();
  assert.equal(response.status, 201);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await bodyOf(response), { result });
  assert.equal(calls, 1);
});

test('command recovery requires the original command permissions and does not disclose revoked outcomes', async () => {
  const { world, cookie } = await actor();
  const get = () => handlePurchaseCommandResult(world.services, makeRequest('/api/purchase/commands/fixture-0001', { cookie }), 'fixture-0001', () => ({
    async result(ctx, key) {
      assert.equal(ctx.companyId, 1);
      assert.equal(key, 'fixture-0001');
      return { operation: 'create', permissions: ['purchase_view', 'purchase_add', 'purchase_edit'], result };
    },
  }));
  assert.equal((await bodyOf(await get())).result.replayed, true);
  world.data.permissions.delete('4:purchase_edit');
  assert.equal((await get()).status, 404);
});
