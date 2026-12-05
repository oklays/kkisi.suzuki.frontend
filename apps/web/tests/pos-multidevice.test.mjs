import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCheckout, PosError } from '@koperasi/domain/pos/sale';
import { MAX_CART_LINES, cartLinesFull, changeQuantity, setQuantity } from '@koperasi/domain/pos/preview';
import { checkoutBlockingReasons } from '../src/features/pos/checkout-state.ts';
import { registerChanged, REGISTER_ERRORS } from '../src/features/pos/register-watch.ts';
import { posErrorResponse } from '../src/infrastructure/pos/http-errors.ts';
import { handleLogin } from '../src/infrastructure/auth/handlers/login.ts';
import { handleSession } from '../src/infrastructure/auth/handlers/session.ts';
import { cookieOf, legacyStyleHash, makeRequest, makeWorld } from './helpers/auth-fakes.mjs';

// Incident 5 Dec 2026 (TOKO S-MART TB II Kp. Bulu): a ~99-line Kredit basket was refused as INVALID_INPUT (limit 80)
// and the counter only showed "Permintaan belum dapat diproses". The limit is now 200, explained on screen and logged.
const KEY = '12345678-1234-4123-8123-123456789012';
const lines = (n) => Array.from({ length: n }, (_, i) => ({ itemId: i + 1, quantity: 9999 }));

test('checkout accepts 200 distinct products and names the 201st as CART_TOO_LARGE, not INVALID_INPUT', () => {
  assert.equal(MAX_CART_LINES, 200);
  assert.equal(parseCheckout({ items: lines(200), paymentType: 'QRIS', idempotencyKey: KEY }).items.length, 200);
  assert.throws(() => parseCheckout({ items: lines(201), paymentType: 'QRIS', idempotencyKey: KEY }), (e) => e instanceof PosError && e.code === 'CART_TOO_LARGE');
  assert.throws(() => parseCheckout({ items: [], paymentType: 'QRIS', idempotencyKey: KEY }), (e) => e.code === 'INVALID_INPUT');
});

test('a maximal 200-line body still fits the 16 kB checkout body cap', () => {
  const body = { items: lines(200).map((l) => ({ itemId: 2147483647 - l.itemId, quantity: 9999 })), memberId: 2147483647, paymentType: 'Kredit', paidAmount: '9999999999', idempotencyKey: KEY, saleDate: '2026-12-05' };
  assert.ok(JSON.stringify(body).length < 16000, `body is ${JSON.stringify(body).length} bytes`);
});

test('the cart refuses a 201st product but still changes quantities of products already in it', () => {
  const product = (id) => ({ id: String(id), stock: 50, priceSen: 100000, discountSen: 0 });
  const full = Array.from({ length: MAX_CART_LINES }, (_, i) => ({ product: product(i + 1), quantity: 1 }));
  assert.equal(cartLinesFull(full, product(999)), true);
  assert.equal(cartLinesFull(full, product(1)), false);
  assert.equal(changeQuantity(full, product(999), 1), full, 'a new line is not added');
  assert.equal(setQuantity(full, product(999), 3), full);
  assert.equal(changeQuantity(full, product(1), 1).find((l) => l.product.id === '1').quantity, 2);
});

test('checkout is blocked, with a reason, for an oversized restored cart and for a register changed elsewhere', () => {
  const input = { session: { checkoutAvailable: true, register: { open: { stale: false }, multiple: false } }, payment: 'Cash', itemCount: 1, totalSen: 1000, paidSen: 1000, remainingSen: null };
  assert.deepEqual(checkoutBlockingReasons(input), []);
  assert.deepEqual(checkoutBlockingReasons({ ...input, itemCount: 200 }), []);
  assert.match(checkoutBlockingReasons({ ...input, itemCount: 201 }).join(' '), /maksimal 200/);
  assert.match(checkoutBlockingReasons({ ...input, registerChanged: true }).join(' '), /perangkat atau aplikasi lain/);
});

test('the register watch flags a session closed, reopened, duplicated or gone stale under the screen', () => {
  const rendered = { open: { noref: 'KRS-202612054692', noKasir: 'KRS01', openedOn: '2026-12-05', stale: false }, multiple: false };
  const live = (open, warnings = []) => ({ open, warnings });
  assert.equal(registerChanged(rendered, live({ noref: 'KRS-202612054692', stale: false })), false);
  assert.equal(registerChanged(rendered, live(null)), true, 'closed by the legacy POS or another device');
  assert.equal(registerChanged(rendered, live({ noref: 'KRS-202612054699', stale: false })), true, 'closed and reopened');
  assert.equal(registerChanged(rendered, live({ noref: 'KRS-202612054692', stale: false }, ['MULTIPLE_OPEN'])), true, 'a second open session');
  assert.equal(registerChanged(rendered, live({ noref: 'KRS-202612054692', stale: true })), true, 'past midnight');
  assert.equal(registerChanged({ open: null, multiple: false }, live(null)), false);
  assert.equal(registerChanged({ open: null, multiple: false }, live({ noref: 'KRS-1', stale: false })), true, 'opened elsewhere');
  for (const code of ['REGISTER_CLOSED', 'REGISTER_AMBIGUOUS', 'REGISTER_STALE']) assert.ok(REGISTER_ERRORS.has(code));
});

test('POS rejections answer their own code and are logged with the code only', async () => {
  const logs = [];
  const services = { deps: { log: (event, fields) => logs.push({ event, ...fields }) } };
  const response = posErrorResponse(services, new PosError('CART_TOO_LARGE'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'CART_TOO_LARGE' });
  assert.equal(posErrorResponse(services, new PosError('INVALID_PRICE')).status, 409);
  assert.deepEqual(logs, [{ event: 'pos_rejected', code: 'CART_TOO_LARGE', status: 400 }, { event: 'pos_rejected', code: 'INVALID_PRICE', status: 409 }]);
});

const PW = 'Pw-Synthetic-1';
const login = (w, username) => handleLogin(w.services, makeRequest('/api/auth/login', { method: 'POST', body: { username, password: PW } }));
const alive = async (w, response) => (await handleSession(w.services, makeRequest('/api/auth/session', { cookie: cookieOf(response) }))).status;

test('a store cashier account is active on one device only: the newest login ends the other one', async () => {
  const w = makeWorld();
  w.addUser({ id: 14, username: 'sonia', roleId: 4, companyId: 2, passwordHash: legacyStyleHash(PW) });
  const first = await login(w, 'sonia');
  assert.equal(await alive(w, first), 200);
  const second = await login(w, 'sonia');
  assert.equal(await alive(w, second), 200);
  assert.equal(await alive(w, first), 401, 'the first device must log in again');
  const reasons = [...w.sessions.rows.values()].map((r) => r.revokedReason).sort();
  assert.deepEqual(reasons, [null, 'superseded']);
  assert.ok(w.logs.some((l) => l.event === 'login_ok' && l.devices === 1));
});

test('administrators (role <= 2) and accounts that cannot sell keep several devices', async () => {
  for (const roleId of [1, 2, 7]) {
    const w = makeWorld();
    w.addUser({ id: 1, username: 'staff', roleId, passwordHash: legacyStyleHash(PW) });
    const first = await login(w, 'staff'); const second = await login(w, 'staff');
    assert.equal(await alive(w, first), 200, `role ${roleId}`); assert.equal(await alive(w, second), 200);
  }
});

test('login fails closed (503) when the permission store cannot say whether the account can sell', async () => {
  const w = makeWorld();
  w.addUser({ id: 14, username: 'sonia', roleId: 4, passwordHash: legacyStyleHash(PW) });
  w.data.failing.add('permissions');
  assert.equal((await login(w, 'sonia')).status, 503);
  assert.equal(w.sessions.rows.size, 0);
});
