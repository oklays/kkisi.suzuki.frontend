import assert from 'node:assert/strict';
import test from 'node:test';
import { loadProductionConfig, whatsappOtpConfigured } from '../src/infrastructure/public-savings/production/config.ts';
import { createOctopushSender } from '../src/infrastructure/public-savings/production/octopush.ts';
import { createProductionSecureLinkService } from '../src/infrastructure/public-savings/production/service.ts';

// Synthetic only: fake gateway, made-up key and member. Nothing is sent anywhere.
const id = (n) => `0199a000-0000-7000-8000-00000000000${n}`;
const KEY = 'owa_' + 'k'.repeat(40), NOW = Date.parse('2027-01-06T10:36:00Z'), URL_ = 'https://smart.example.test/simpanan-sukarela?k=' + 'T'.repeat(43);
const ENV = { PSS_PRODUCTION: '1', APP_ENV: 'production', APP_ORIGIN: 'https://smart.example.test', PSS_HASH_KEY: 'ab'.repeat(32), PSS_ENCRYPTION_KEY: 'cd'.repeat(32),
  DATABASE_URL_PSS: 'mysql://n1608204_nxpss:secret-pass@127.0.0.1:3307/n1608204_kkisi_pss?connection_limit=2', PSS_WA_PROVIDER: 'octopush',
  OWA_URL: 'https://wa.example.test', OWA_API_KEY: KEY, OWA_SENDER_ID: id(1), OWA_CONTENT_ID: id(2), OWA_OTP_CONTENT_ID: id(5) };
const OTP = { kind: 'OTP', to: '6281234567890', memberName: 'Budi\nSantoso', code: '048213', expiresAt: NOW + 300_000, challengeRef: 'a'.repeat(32) };
const LINK = { kind: 'LINK', to: '6281234567890', memberName: 'Budi', expiresLabel: 'x', expiresAt: Date.parse('2027-01-13T10:41:00Z'), token: 'T'.repeat(43), url: URL_ };

function fake(reply = () => null, contact = {}) {
  const calls = [];
  const sender = createOctopushSender(loadProductionConfig(ENV).octopush, async (url, init) => {
    const path = url.replace('https://wa.example.test/api/v1', '');
    calls.push({ path, key: init.headers['Idempotency-Key'], body: JSON.parse(init.body) });
    const [status, data] = reply(path) ?? (path === '/contacts' ? [200, { id: id(3), consents: ['service'], suppressed: [], ...contact }] : [202, { message_id: id(4) }]);
    return { ok: status < 400, status, json: async () => data };
  }, { clock: () => NOW });
  return { calls, sender };
}

test('config: Octopush is explicit, complete or refused, and never mixed with Meta', () => {
  const config = loadProductionConfig({ ...ENV, PSS_WA_PHONE_NUMBER_ID: '123456789012345' });
  assert.equal(config.whatsapp, null); assert.equal(config.otpChannel, 'WHATSAPP'); assert.equal(whatsappOtpConfigured(config), true);
  for (const field of ['OWA_URL', 'OWA_API_KEY', 'OWA_SENDER_ID', 'OWA_CONTENT_ID', 'OWA_OTP_CONTENT_ID']) assert.throws(() => loadProductionConfig({ ...ENV, [field]: '' }), { field });
  assert.throws(() => loadProductionConfig({ ...ENV, OWA_OTP_CONTENT_ID: id(2) }), { field: 'OWA_OTP_CONTENT_ID' }, 'link and OTP contents must differ');
  assert.throws(() => loadProductionConfig({ ...ENV, PSS_WA_PROVIDER: 'other' }), { field: 'PSS_WA_PROVIDER' });
});

test('OTP: approved OTP content, WIB time, own deadline and one key per challenge', async () => {
  const { calls, sender } = fake();
  assert.equal(await sender.send(OTP), id(4));
  assert.deepEqual(calls[1], { path: '/messages', key: `otp-wajib-${'a'.repeat(32)}`,
    body: { sender_id: id(1), contact_id: id(3), content_id: id(5), variables: { 1: 'Budi Santoso', 2: '048213', 3: '17.41' }, expires_in_seconds: 300 } });
  await assert.rejects(sender.send({ ...OTP, expiresAt: NOW }), { code: 'MESSAGE_INVALID' });
});

test('link: approved link content with the full personal URL', async () => {
  const { calls, sender } = fake();
  await sender.send(LINK);
  assert.deepEqual(calls[1].body, { sender_id: id(1), contact_id: id(3), content_id: id(2), variables: { 1: 'Budi', 2: '13 Januari 2027, 17.41', 3: URL_ } });
  await assert.rejects(sender.send({ ...LINK, url: 'https://evil.test/x' }), { code: 'MESSAGE_INVALID' });
});

test('refusals carry a code only: no consent, opted out, sender offline', async () => {
  await assert.rejects(fake(undefined, { consents: [] }).sender.prepare(OTP.to, 'Budi'), { code: 'OWA_CONSENT_REQUIRED' });
  await assert.rejects(fake(undefined, { suppressed: ['all'] }).sender.send(OTP), { code: 'OWA_RECIPIENT_SUPPRESSED' });
  const offline = fake((p) => (p === '/messages' ? [409, { error: { code: 'SENDER_NOT_READY', message: '048213 6281234567890' } }] : null));
  await assert.rejects(offline.sender.send(OTP), (e) => e.message === 'OWA_SENDER_NOT_READY');
});

/** Just enough of the feature database for issuing a link and requesting a code. */
function service(sender) {
  const sql = []; let link = null;
  const member = { id: 12, nik: 'SYN12', name: 'Budi', section: 'A', location: 'T', phone: '0812 3456 7890', email: null, status: 'AKTIVE', exited: false };
  const execute = async (q, p = []) => {
    sql.push([q, p]);
    if (q.startsWith('INSERT INTO pss_link')) link = { id: p[0], member_id: p[1], contact_hash: p[6], state: 'ACTIVE', expires_ms: p[7], failed_attempts: 0, doc_no: null };
    return [q.startsWith('SELECT * FROM pss_link') ? [link] : []];
  };
  const c = { execute, query: async () => [[]], beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release() {} };
  const s = createProductionSecureLinkService({ config: loadProductionConfig(ENV), whatsapp: sender, email: null, intake: {}, clock: () => NOW, pool: { execute, getConnection: async () => c, end: async () => {} },
    legacy: { member: async () => member, deductions: async () => [{ type: 'SIMPANAN WAJIB', amount: '150000.00', status: 1 }], openRequests: async () => 0 } });
  return { s, sql, deliveries: () => sql.filter(([q]) => q.includes('pss_delivery')).map(([, p]) => p.slice(1, 5)) };
}

test('service: link and OTP both go through Octopush and are recorded as QUEUED', async () => {
  const { calls, sender } = fake();
  const w = service(sender);
  const issued = await w.s.issueLink('12', undefined, 'WHATSAPP');
  assert.deepEqual(issued.delivery, { channel: 'WHATSAPP', status: 'QUEUED', destination: '+62 812-****-7890' });
  const challenge = await w.s.requestChallenge(new URL(issued.url, 'https://x').searchParams.get('k'));
  assert.deepEqual([challenge.channel, challenge.destination], ['WHATSAPP', '+62 812-****-7890']);
  assert.deepEqual(calls.filter((c) => c.path === '/messages').map((c) => c.body.content_id), [id(2), id(5)]);
  assert.deepEqual(w.deliveries(), [['LINK', 'WHATSAPP', 'QUEUED', id(4)], ['OTP', 'WHATSAPP', 'QUEUED', id(4)]]);
});

test('service: a member who cannot be messaged keeps the earlier link, even for a copied link; a refused OTP is invalidated', async () => {
  for (const [contact, code] of [[{ consents: [] }, 'CONTACT_NOT_OPTED_IN'], [{ suppressed: ['service'] }, 'CONTACT_OPTED_OUT']]) {
    const w = service(fake(undefined, contact).sender);
    await assert.rejects(w.s.issueLink('12', undefined, 'COPY'), { code });
    assert.deepEqual(w.sql, []);
  }
  const w = service(fake((p) => (p === '/messages' ? [409, { error: { code: 'SENDER_NOT_READY' } }] : null)).sender);
  const issued = await w.s.issueLink('12', undefined, 'COPY');
  await assert.rejects(w.s.requestChallenge(new URL(issued.url, 'https://x').searchParams.get('k')), { code: 'DELIVERY_UNAVAILABLE' });
  assert.ok(w.sql.at(-1)[0].startsWith('UPDATE pss_challenge SET state=2,code_hash=NULL WHERE id=?'));
});
