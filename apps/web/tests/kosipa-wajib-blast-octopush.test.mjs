import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { wajibBlastPorts } from '../src/infrastructure/console/apicoid-whatsapp.ts';
import { OCTOPUSH_TEMPLATE, createOctopushBlastGateway, octopushBlastConfig, octopushPayload } from '../src/infrastructure/console/octopush-whatsapp-blast.ts';
import { SecureLinkRefused, resolveSecurePlan, sendWajibBlastBatch, wajibBlastStatus } from '@koperasi/application/kosipa/wajib-link';

// Everything here is synthetic: a fake gateway, a made-up key and made-up members. Nothing is sent anywhere.
const KEY = 'owa_' + 'k'.repeat(40);
const SENDER = '0199a000-0000-7000-8000-000000000001', CONTENT = '0199a000-0000-7000-8000-000000000002';
const CONTACT = '0199a000-0000-7000-8000-000000000003', MESSAGE = '0199a000-0000-7000-8000-000000000004';
const ENV = { KOSIPA_WA_BLAST_ENABLED: 'true', KOSIPA_WA_BLAST_PROVIDER: 'octopush', OWA_URL: 'https://wa.example.test', OWA_API_KEY: KEY,
  OWA_SENDER_ID: SENDER, OWA_CONTENT_ID: CONTENT, APP_ENV: 'production' };
const URL_ = 'https://smart.example.test/simpanan-sukarela?k=' + 'T'.repeat(43);
const MSG = { to: '6281234567890', kind: 'TEMPLATE', name: OCTOPUSH_TEMPLATE.name, language: 'id', bodyParams: ['Budi', '13 Januari 2027, 17.41', URL_], buttonParam: null };

/** A fake Octopush API; `reply(path, attempt)` may override an answer or throw. */
function fake(reply = () => null, contact = {}) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    const path = url.replace('https://wa.example.test/api/v1', '');
    calls.push({ path, headers: init.headers, body: JSON.parse(init.body), redirect: init.redirect });
    const [status, data] = reply(path, calls.filter((c) => c.path === path).length)
      ?? (path === '/contacts' ? [200, { id: CONTACT, consents: ['service'], suppressed: [], ...contact }] : [202, { message_id: MESSAGE, status: 'queued' }]);
    return { ok: status < 400, status, json: async () => data };
  };
  return { calls, gateway: createOctopushBlastGateway(octopushBlastConfig(ENV), fetchImpl) };
}
const refuse = (path, status, code) => fake((p) => (p === path ? [status, { error: { code, message: 'detail 6281234567890' } }] : null));

test('config fails closed; the provider is selected by env only and is secure-link only', () => {
  assert.deepEqual(octopushBlastConfig(ENV), { baseUrl: 'https://wa.example.test', apiKey: KEY, senderId: SENDER, contentId: CONTENT });
  assert.equal(octopushBlastConfig({ ...ENV, OWA_URL: 'http://localhost:8088' }).baseUrl, 'http://localhost:8088');
  for (const bad of [{ KOSIPA_WA_BLAST_ENABLED: 'false' }, { KOSIPA_WA_BLAST_PROVIDER: undefined }, { OWA_URL: '' }, { OWA_URL: 'http://wa.example.test' },
    { OWA_URL: 'https://u:p@wa.example.test' }, { OWA_URL: 'https://wa.example.test/api/v1' }, { OWA_API_KEY: '' }, { OWA_API_KEY: 'apic_' + 'x'.repeat(40) },
    { OWA_SENDER_ID: 'abc' }, { OWA_CONTENT_ID: undefined }]) {
    assert.equal(octopushBlastConfig({ ...ENV, ...bad }), null, JSON.stringify(bad));
    // Even with a complete api.co.id setup beside it, a broken Octopush setup never falls back to that provider.
    if (!('KOSIPA_WA_BLAST_PROVIDER' in bad)) assert.equal(wajibBlastPorts({ ...ENV, APICOID_API_KEY: 'apic_' + 'x'.repeat(40), APICOID_WA_SENDER: '628197643968', ...bad }), null);
  }
  const ports = wajibBlastPorts(ENV);
  assert.deepEqual([ports.channel, ports.secureOnly], ['octopush', true]);
  assert.equal(wajibBlastPorts({ ...ENV, APP_ENV: 'development' }), null, 'outside production test recipients stay mandatory');
  assert.equal(resolveSecurePlan(OCTOPUSH_TEMPLATE, 'https://smart.example.test/simpanan-sukarela?k=').mode, 'TEMPLATE');
});

test('payload: exactly the three variables of the content, deadline without WIB, full URL', () => {
  const config = octopushBlastConfig(ENV);
  assert.deepEqual(octopushPayload(config, CONTACT, MSG), { sender_id: SENDER, contact_id: CONTACT, content_id: CONTENT, variables: { 1: 'Budi', 2: '13 Januari 2027, 17.41', 3: URL_ } });
  assert.throws(() => octopushPayload(config, CONTACT, { ...MSG, to: '021888' }), { code: 'RECIPIENT_INVALID' });
  for (const bodyParams of [['Budi', 'x'], ['', 'x', URL_], ['Budi', 'x', 'https://a.test/' + 'x'.repeat(600)]]) {
    assert.throws(() => octopushPayload(config, CONTACT, { ...MSG, bodyParams }), { code: 'OWA_VARIABLES_INVALID', fatal: true });
  }
  assert.throws(() => octopushPayload(config, CONTACT, { to: MSG.to, kind: 'MESSAGE', body: 'x', buttonText: 'x', url: URL_ }), { code: 'OWA_MESSAGE_UNSUPPORTED' });
});

test('gateway: saves the contact, never records consent, queues with one idempotency key per link', async () => {
  const { calls, gateway } = fake();
  await gateway.prepare({ to: MSG.to, name: 'Budi' });
  assert.deepEqual(await gateway.send(MSG), { messageId: MESSAGE, queued: true });
  assert.deepEqual(calls.map((c) => c.path), ['/contacts', '/messages']);
  assert.deepEqual(calls[0].body, { phone: '+6281234567890', display_name: 'Budi', tags: ['anggota'] });
  assert.equal(calls[1].headers['Idempotency-Key'], `wajib-${createHash('sha256').update(URL_).digest('hex').slice(0, 40)}`);
  assert.ok(calls.every((c) => c.headers.Authorization === `Bearer ${KEY}` && c.redirect === 'error'));
});

test('gateway: a member without consent or on the suppression list is refused before any message', async () => {
  for (const [contact, code] of [[{ consents: ['marketing'] }, 'OWA_CONSENT_REQUIRED'], [{ suppressed: ['all'] }, 'OWA_RECIPIENT_SUPPRESSED'], [{ suppressed: ['service'] }, 'OWA_RECIPIENT_SUPPRESSED']]) {
    const { calls, gateway } = fake(undefined, contact);
    await assert.rejects(gateway.prepare({ to: MSG.to, name: 'Budi' }), { code, fatal: false });
    assert.deepEqual(calls.map((c) => c.path), ['/contacts']);
  }
});

test('gateway failures: member codes do not stop the run, configuration and outages do; no provider text or number leaks', async () => {
  for (const [status, code, fatal] of [[422, 'CONSENT_REQUIRED', false], [422, 'RECIPIENT_SUPPRESSED', false], [409, 'SENDER_NOT_READY', true],
    [422, 'CONTENT_NOT_APPROVED', true], [422, 'INVALID_INPUT', true], [401, 'UNAUTHENTICATED', true], [429, 'RATE_LIMITED', true]]) {
    await assert.rejects(refuse('/messages', status, code).gateway.send(MSG), (e) => e.code === `OWA_${code}` && e.fatal === fatal && !e.message.includes('6281'));
  }
  await assert.rejects(refuse('/contacts', 422, 'INVALID_INPUT').gateway.send(MSG), { code: 'OWA_INVALID_INPUT', fatal: false });
  await assert.rejects(refuse('/contacts', 403, 'FORBIDDEN').gateway.send(MSG), { code: 'OWA_FORBIDDEN', fatal: true });
  await assert.rejects(fake(() => [200, {}]).gateway.send(MSG), { code: 'OWA_BAD_RESPONSE', fatal: true });
  await assert.rejects(fake(() => { throw new Error('ECONNREFUSED'); }).gateway.send(MSG), { code: 'UNREACHABLE', fatal: true });
});

test('gateway: a lost or 5xx answer is repeated once with the same key, never more', async () => {
  for (const first of [() => { throw new Error('socket hang up'); }, () => [503, null]]) {
    const { calls, gateway } = fake((p, n) => (p === '/messages' && n === 1 ? first() : null));
    assert.equal((await gateway.send(MSG)).messageId, MESSAGE);
    const posts = calls.filter((c) => c.path === '/messages');
    assert.equal(posts.length, 2);
    assert.equal(posts[0].headers['Idempotency-Key'], posts[1].headers['Idempotency-Key']);
    assert.deepEqual(posts[0].body, posts[1].body);
  }
  const down = fake((p) => (p === '/messages' ? [503, null] : null));
  await assert.rejects(down.gateway.send(MSG), { code: 'HTTP_503', fatal: true });
  assert.equal(down.calls.filter((c) => c.path === '/messages').length, 2);
});

// ------------------------------------------------------------------------------------------------------- blast run
const actor = { userId: 7, capabilities: new Set(['kosipa.savings.view', 'kosipa.member.view']), requestId: 'test' };
function run(gateway, { last = new Map(), issueError = null, queued = 0, members = [12] } = {}) {
  const log = [];
  const ports = {
    blast: { ...wajibBlastPorts(ENV), gateway, throttle: undefined, pauseMs: 0 },
    reader: { batch: async () => members.map((id) => ({ id, name: 'Budi', nik: `SYN${id}`, phone: '0812-3456-7890' })) },
    status: { lastOutcomes: async () => last, queuedSince: async (since) => { log.push(['since', since.toISOString()]); if (queued instanceof Error) throw queued; return queued; } },
    audit: { append: async (e) => { log.push(['audit', e.action, e.detail]); } }, now: () => new Date('2027-01-06T10:41:00Z'),
  };
  const issuer = {
    linkPrefix: 'https://smart.example.test/simpanan-sukarela?k=',
    issue: async () => { log.push(['issue']); if (issueError) throw issueError; return { linkRef: 'a'.repeat(32), url: URL_, expiresAt: Date.parse('2027-01-13T10:41:00Z') }; },
    delivered: async (...a) => { log.push(['delivered', a[1], a[2], a[3]]); },
    revoke: async () => { log.push(['revoke']); },
  };
  const body = { selection: { mode: 'ids', ids: [12] }, linkKind: 'SECURE', mode: 'TEMPLATE' };
  return { log, ports, issuer, body, send: () => sendWajibBlastBatch(ports, actor, body, 'https://example.test/simpanan-wajib', { issuer }) };
}

test('blast: an accepted message is reported as QUEUED everywhere, never as sent', async () => {
  const { calls, gateway } = fake();
  const r = run(gateway);
  const result = await r.send();
  assert.equal(result.results[0].outcome, 'QUEUED');
  assert.deepEqual(calls.at(-1).body.variables, { 1: 'Budi', 2: '13 Januari 2027, 17.41', 3: URL_ });
  assert.deepEqual(r.log.filter((l) => l[0] === 'delivered'), [['delivered', 'QUEUED', MESSAGE, null]]);
  const audit = r.log.find((l) => l[0] === 'audit');
  assert.equal(audit[1], 'kosipa.wajib_link.queued');
  assert.equal(audit[2].channel, 'octopush');
  assert.ok(!JSON.stringify(r.log).includes('T'.repeat(43)), 'the token is never logged');

  const again = run(fake().gateway, { last: new Map([[12, { outcome: 'QUEUED', at: '2027-01-06T09:00:00Z' }]]) });
  assert.equal((await again.send()).results[0].reason, 'RECENT', 'a queued link is not queued twice within 24 h');
});

test('blast: no consent = no link issued (the earlier link survives); a refused send revokes the new one', async () => {
  const none = run(fake(undefined, { consents: [] }).gateway);
  const skipped = await none.send();
  assert.deepEqual([skipped.results[0].outcome, skipped.results[0].reason, skipped.halted], ['SKIPPED', 'OWA_CONSENT_REQUIRED', null]);
  assert.ok(!none.log.some((l) => l[0] === 'issue'));

  const down = run(refuse('/messages', 409, 'SENDER_NOT_READY').gateway);
  const failed = await down.send();
  assert.deepEqual([failed.results[0].outcome, failed.halted], ['FAILED', 'OWA_SENDER_NOT_READY']);
  assert.deepEqual(down.log.filter((l) => l[0] !== 'audit' && l[0] !== 'since').map((l) => l[0]), ['issue', 'delivered', 'revoke']);

  const badKey = run(refuse('/contacts', 401, 'UNAUTHENTICATED').gateway);
  assert.equal((await badKey.send()).halted, 'OWA_UNAUTHENTICATED');
  assert.ok(!badKey.log.some((l) => l[0] === 'issue'));

  const refused = run(fake().gateway, { issueError: new SecureLinkRefused('PENDING_CONFLICT') });
  assert.equal((await refused.send()).results[0].reason, 'PENDING_CONFLICT');
});

test('blast: the shared link is not offered and is rejected; status explains a missing secure link', async () => {
  const r = run(fake().gateway);
  const link = 'https://example.test/simpanan-wajib';
  const status = await wajibBlastStatus(r.ports, actor, link, { issuer: r.issuer });
  assert.deepEqual([status.available, status.secureOnly, status.mode], [true, true, 'TEMPLATE']);
  assert.deepEqual(await wajibBlastStatus(r.ports, actor, link, { unavailable: 'UNCONFIGURED' }), { available: false, reason: 'SECURE_UNCONFIGURED' });
  await assert.rejects(sendWajibBlastBatch(r.ports, actor, { ...r.body, linkKind: 'SHARED', text: 'Buka {link}' }, link, { issuer: r.issuer }), { code: 'BLAST_TEMPLATE_UNSUPPORTED' });
});

test('blast: at most 500 links per rolling 24 h, whatever the officer selects; an unreadable count sends nothing', async () => {
  const link = 'https://example.test/simpanan-wajib';
  const near = run(fake().gateway, { queued: 498, members: [12, 13, 14] });
  assert.deepEqual((await wajibBlastStatus(near.ports, actor, link, { issuer: near.issuer })).quota, { max: 500, left: 2 });
  const result = await near.send();
  assert.deepEqual([result.results.map((r) => [r.id, r.outcome]), result.halted, result.done], [[[12, 'QUEUED'], [13, 'QUEUED']], 'DAILY_LINK_LIMIT', false]);
  assert.equal(near.log.filter((l) => l[0] === 'issue').length, 2, 'no link is issued (and none revoked) for the member beyond the limit');
  assert.equal(near.log.find((l) => l[0] === 'since')[1], '2027-01-05T10:41:00.000Z');

  const full = fake();
  assert.deepEqual([(await run(full.gateway, { queued: 512 }).send()).results, full.calls.length], [[], 0]);
  for (const queued of [new Error('db down'), Number.NaN]) {
    const unknown = fake(), r = run(unknown.gateway, { queued });
    assert.deepEqual((await wajibBlastStatus(r.ports, actor, link, { issuer: r.issuer })).quota, { max: 500, left: null });
    await assert.rejects(r.send(), { code: 'BLAST_QUOTA_UNKNOWN' });
    assert.equal(unknown.calls.length, 0);
  }
});

test('blast: on the next day members whose link still works are skipped, unless the officer asks to resend', async () => {
  const last = (at) => new Map([[12, { outcome: 'QUEUED', at }]]);
  const next = run(fake().gateway, { last: last('2027-01-04T10:00:00Z') });
  assert.equal((await next.send()).results[0].reason, 'LINK_ACTIVE');
  assert.ok(!next.log.some((l) => l[0] === 'issue'));
  next.body.resend = true;
  assert.equal((await next.send()).results[0].outcome, 'QUEUED');
  assert.equal((await run(fake().gateway, { last: last('2026-12-30T10:00:00Z') }).send()).results[0].outcome, 'QUEUED', 'an expired link may be replaced');
});

test('the page offers no wa.me button beside the Octopush panel', () => {
  const source = readFileSync(new URL('../src/components/console/kosipa/WajibLinkWorkbench.tsx', import.meta.url), 'utf8');
  for (const guarded of ["{!gatewayOnly && <a className={`wl-btn wl-btn-wa", '{!gatewayOnly && <section className="mform-group wl-message"', '{count > 0 && !gatewayOnly && <button type="button" className="wl-btn wl-btn-wa"', '{queue && !gatewayOnly && (', '{!gatewayOnly && <td data-label="Aksi">']) assert.ok(source.includes(guarded), guarded);
});

test('the Octopush key never reaches client code', () => {
  for (const f of ['src/components/console/kosipa/WajibBlastPanel.tsx', 'src/components/console/kosipa/WajibLinkWorkbench.tsx']) {
    assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /OWA_API_KEY|owa_|octopush-whatsapp-blast|process\.env/);
  }
});
