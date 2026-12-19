import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { apiCoIdConfig, blastPolicy, createApiCoIdGateway, sendPayload, toTemplateInfo, wajibBlastPorts } from '../src/infrastructure/console/apicoid-whatsapp.ts';

const KEY = 'apic_' + 'x'.repeat(40);
const ENV = { KOSIPA_WA_BLAST_ENABLED: 'true', APICOID_API_KEY: KEY, APICOID_WA_SENDER: '628197643968', APP_ENV: 'production' };
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('config fails closed: flag, key, sender, https base URL', () => {
  assert.deepEqual(apiCoIdConfig(ENV), { baseUrl: 'https://chat.api.co.id', apiKey: KEY, sender: '628197643968', templateName: 'kkisi_kenaikan_simpanan_wajib', secureTemplateName: 'kkisi_link_pribadi_simpanan_wajib', templateLanguage: 'id' });
  assert.equal(apiCoIdConfig({ ...ENV, KOSIPA_WA_BLAST_ENABLED: '1' }), null);
  assert.equal(apiCoIdConfig({ ...ENV, APICOID_API_KEY: '' }), null);
  assert.equal(apiCoIdConfig({ ...ENV, APICOID_WA_SENDER: '0819' }), null);
  assert.equal(apiCoIdConfig({ ...ENV, APICOID_BASE_URL: 'http://chat.api.co.id' }), null);
});

test('production uses selected members even with an old test list, while operator permissions still apply', () => {
  const env = { ...ENV, KOSIPA_WA_BLAST_TEST_RECIPIENTS: '6281234567890', KOSIPA_WA_BLAST_USER_IDS: '7' };
  const ports = wajibBlastPorts(env);
  assert.equal(ports.testRecipients, null);
  assert.equal(ports.mayBlast(7), true);
  assert.equal(ports.mayBlast(8), false);
  assert.equal(wajibBlastPorts({ ...env, KOSIPA_WA_BLAST_USER_IDS: '7,x' }), null);
});

test('Meta bot resolves the registered phone from the selected member and keeps non-production restricted', async () => {
  const { wajibBlastStatus, sendWajibBlastBatch } = await import('@koperasi/application/kosipa/wajib-link');
  const env = { KOSIPA_WA_BLAST_ENABLED: 'true', KOSIPA_WA_BLAST_PROVIDER: 'meta', META_WA_ACCESS_TOKEN: 'x'.repeat(40),
    META_WA_PHONE_NUMBER_ID: '123456789', META_WA_WABA_ID: '987654321', KOSIPA_WA_BLAST_TEST_RECIPIENTS: '628111111111' };
  const actor = { userId: 7, capabilities: new Set(['kosipa.savings.view', 'kosipa.member.view']), requestId: 'test' };
  const link = 'https://example.test/simpanan-wajib';
  const selection = { mode: 'ids', ids: [12] };
  for (const APP_ENV of ['production', 'staging']) {
    const recipients = [];
    const gateway = {
      describe: async () => ({ sender: 'Simulasi', template: null }),
      send: async ({ to }) => { recipients.push(to); return { messageId: 'fake' }; },
    };
    const ports = {
      blast: { ...wajibBlastPorts({ ...env, APP_ENV }), gateway },
      reader: { batch: async (selected) => {
        assert.deepEqual(selected, selection);
        return [{ id: 12, name: 'Simulasi', nik: 'SYN12', phone: '0812-3456-7890' }];
      } },
      audit: { append: async () => {} }, now: () => new Date(),
    };
    const status = await wajibBlastStatus(ports, actor, link);
    assert.equal(status.testRecipients, APP_ENV === 'production' ? null : 1);
    const result = await sendWajibBlastBatch(ports, actor, { selection, mode: status.mode, text: 'Silakan buka {link}' }, link);
    assert.deepEqual(recipients, APP_ENV === 'production' ? ['6281234567890'] : []);
    assert.equal(result.results[0].outcome, APP_ENV === 'production' ? 'SENT' : 'SKIPPED');
  }
});

test('policy: outside production test recipients are mandatory and a malformed list refuses everybody', () => {
  assert.deepEqual(blastPolicy(ENV), { allowedUserIds: null, testRecipients: null });
  assert.equal(blastPolicy({ ...ENV, APP_ENV: 'development' }), null, 'local copy of member data must never reach real members');
  assert.equal(blastPolicy({ ...ENV, APP_ENV: undefined }), null);
  assert.equal(blastPolicy({ ...ENV, APP_ENV: 'staging', KOSIPA_WA_BLAST_TEST_RECIPIENTS: 'invalid' }), null);
  assert.deepEqual([...blastPolicy({ ...ENV, APP_ENV: 'development', KOSIPA_WA_BLAST_TEST_RECIPIENTS: '+6281234567890' }).testRecipients], ['6281234567890']);
  assert.equal(blastPolicy({ ...ENV, KOSIPA_WA_BLAST_USER_IDS: '1,abc' }), null);
  const ports = wajibBlastPorts({ ...ENV, KOSIPA_WA_BLAST_USER_IDS: '7' });
  assert.deepEqual([ports.mayBlast(7), ports.mayBlast(8)], [true, false]);
  assert.equal(wajibBlastPorts({ ...ENV, KOSIPA_WA_BLAST_ENABLED: 'false' }), null);
});

test('payloads match the api.co.id Postman collection (template + URL button, interactive cta_url)', () => {
  assert.deepEqual(sendPayload('cm-phone', { to: '6281234567890', kind: 'TEMPLATE', name: 't', language: 'id', bodyParams: ['Budi', '31 Desember 2026, 23.59'], buttonParam: 'https://app.kkisitb2.id/simpanan-wajib' }), {
    phone_number: '6281234567890', channel: 'whatsapp', whatsapp_phone_number_id: 'cm-phone', message_type: 'template',
    template: { name: 't', language: { code: 'id' }, components: [
      { type: 'body', parameters: [{ type: 'text', text: 'Budi' }, { type: 'text', text: '31 Desember 2026, 23.59' }] },
      { type: 'button', sub_type: 'url', index: 0, parameters: [{ type: 'text', text: 'https://app.kkisitb2.id/simpanan-wajib' }] }] } });
  assert.deepEqual(sendPayload('cm-phone', { to: '6281234567890', kind: 'MESSAGE', body: 'Halo', buttonText: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' }).interactive,
    { type: 'cta_url', body: { text: 'Halo' }, action: { name: 'cta_url', parameters: { display_text: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' } } });
  assert.throws(() => sendPayload('p', { to: '021888', kind: 'MESSAGE', body: 'x', buttonText: 'x', url: 'x' }), { code: 'RECIPIENT_INVALID' });
  assert.deepEqual(toTemplateInfo({ template_name: 'a', language: 'id', status: 'pending', category: 'MARKETING', content: 'Hi {{1}}', header_type: 'TEXT', header_content: 'H',
    buttons: [{ type: 'URL', text: 'Buka', url: '{{3}}' }] }), { name: 'a', language: 'id', status: 'PENDING', category: 'MARKETING', header: 'H', body: 'Hi {{1}}', buttonText: 'Buka', buttonUrl: '{{3}}' });
});

test('gateway: resolves the connected sender id, caches the template, maps errors to codes (fatal for auth/outage)', async () => {
  const calls = [];
  let sendStatus = 200;
  const fetchImpl = async (url, init) => {
    calls.push([init.method, url.replace('https://chat.api.co.id/api/v1/public', ''), init.headers.Authorization === `Bearer ${KEY}`]);
    const body = (status, data) => ({ ok: status < 400, status, json: async () => data });
    if (url.endsWith('/phone-numbers')) return body(200, { success: true, data: [{ id: 'cm-other', display_phone_number: '+62 857-7069-7612', connection_status: 'connected' },
      { id: 'cm-kkisi', display_phone_number: '+62 819-7643-968', connection_status: 'connected' }] });
    if (url.includes('/templates')) return body(200, { success: true, data: [{ template_name: 'kkisi_kenaikan_simpanan_wajib', language: 'id', status: 'PENDING', content: 'Hi {{1}}', buttons: [] }] });
    if (sendStatus !== 200) return body(sendStatus, { success: false, error: { code: 'window_closed', message: 'secret detail 6281234567890' } });
    return body(200, { success: true, data: { message_id: 'wamid.1', customer_id: 'c1' } });
  };
  const gw = createApiCoIdGateway(apiCoIdConfig(ENV), fetchImpl);
  const d = await gw.describe(); await gw.describe();
  assert.deepEqual([d.sender, d.template.status], ['+62 819-7643-968', 'PENDING']);
  assert.equal(calls.filter((c) => c[1].startsWith('/templates')).length, 1, 'template cached');
  const m = { to: '6281234567890', kind: 'MESSAGE', body: 'Halo', buttonText: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' };
  assert.deepEqual(await gw.send(m), { messageId: 'wamid.1' });
  assert.ok(calls.every((c) => c[2]), 'Bearer API key on every call');
  sendStatus = 400;
  await assert.rejects(gw.send(m), (e) => e.code === 'APICOID_WINDOW_CLOSED' && e.fatal === false && !e.message.includes('6281'));
  sendStatus = 401;
  await assert.rejects(gw.send(m), (e) => e.fatal === true);
  const offline = createApiCoIdGateway(apiCoIdConfig(ENV), async () => { throw new Error('ECONNREFUSED'); });
  await assert.rejects(offline.describe(), (e) => e.code === 'UNREACHABLE' && e.fatal === true);
});

test('route: GET status and POST send share the CSRF-guarded handler; the key never reaches client code', () => {
  const route = read('src/app/api/kosipa/wajib-link/blast/route.ts');
  assert.match(route, /export async function GET/); assert.match(route, /export async function POST/);
  for (const f of ['src/components/console/kosipa/WajibBlastPanel.tsx', 'src/components/console/kosipa/WajibLinkWorkbench.tsx']) assert.doesNotMatch(read(f), /APICOID_API_KEY|process\.env|apic_|apicoid-whatsapp/);
});

test('provider meta: config, Cloud API payloads, template mapping, error codes', async () => {
  const { metaBlastConfig, metaPayload, metaTemplateInfo, createMetaBlastGateway } = await import('../src/infrastructure/console/meta-whatsapp-blast.ts');
  const TOKEN = 'EAA' + 'y'.repeat(40);
  const env = { KOSIPA_WA_BLAST_ENABLED: 'true', KOSIPA_WA_BLAST_PROVIDER: 'meta', META_WA_ACCESS_TOKEN: TOKEN, META_WA_PHONE_NUMBER_ID: '1495690540294522', META_WA_WABA_ID: '1538971244762611', APP_ENV: 'production' };
  const cfg = metaBlastConfig(env);
  assert.equal(cfg.apiVersion, 'v21.0');
  assert.equal(metaBlastConfig({ ...env, META_WA_WABA_ID: '' }), null);
  assert.equal(apiCoIdConfig({ ...ENV, KOSIPA_WA_BLAST_PROVIDER: 'meta' }), null, 'one provider at a time');
  assert.equal(wajibBlastPorts(env).channel, 'meta', 'meta provider selected');
  assert.equal(wajibBlastPorts(ENV).channel, 'api_co_id');
  assert.deepEqual(metaPayload({ to: '6281933062605', kind: 'MESSAGE', body: 'Halo', buttonText: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' }), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to: '6281933062605', type: 'interactive',
    interactive: { type: 'cta_url', body: { text: 'Halo' }, action: { name: 'cta_url', parameters: { display_text: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' } } } });
  assert.deepEqual(metaPayload({ to: '6281933062605', kind: 'TEMPLATE', name: 't', language: 'id', bodyParams: ['Budi'], buttonParam: 'simpanan-wajib' }).template.components[1],
    { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'simpanan-wajib' }] });
  assert.deepEqual(metaTemplateInfo({ name: 't', language: 'id', status: 'APPROVED', category: 'UTILITY', components: [{ type: 'HEADER', format: 'TEXT', text: 'H' }, { type: 'BODY', text: 'Hi {{1}}' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Buka', url: 'https://app.kkisitb2.id/{{1}}' }] }] }),
  { name: 't', language: 'id', status: 'APPROVED', category: 'UTILITY', header: 'H', body: 'Hi {{1}}', buttonText: 'Buka', buttonUrl: 'https://app.kkisitb2.id/{{1}}' });
  let reply = { ok: true, status: 200, data: { messages: [{ id: 'wamid.ABC' }] } };
  const gw = createMetaBlastGateway(cfg, async (url, init) => {
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
    if (url.includes('/message_templates')) return { ok: true, status: 200, json: async () => ({ data: [] }) };
    if (init.method === 'GET') return { ok: true, status: 200, json: async () => ({ display_phone_number: '+62 819-7643-968' }) };
    return { ok: reply.ok, status: reply.status, json: async () => reply.data };
  });
  assert.deepEqual(await gw.describe(), { sender: '+62 819-7643-968', template: null, secureTemplate: null });
  const m = { to: '6281933062605', kind: 'MESSAGE', body: 'Halo', buttonText: 'Ajukan Kenaikan', url: 'https://app.kkisitb2.id/simpanan-wajib' };
  assert.deepEqual(await gw.send(m), { messageId: 'wamid.ABC' });
  reply = { ok: false, status: 400, data: { error: { code: 131026 } } };
  await assert.rejects(gw.send(m), (e) => e.code === 'META_131026' && !e.fatal);
  reply = { ok: false, status: 401, data: { error: { code: 190 } } };
  await assert.rejects(gw.send(m), (e) => e.code === 'META_190' && e.fatal);
});

test('Meta 132001 stops the blast, clears stale template metadata and never retries the send', async () => {
  const { createMetaBlastGateway } = await import('../src/infrastructure/console/meta-whatsapp-blast.ts');
  const cfg = { phoneNumberId: '12345678', wabaId: '34567890', accessToken: 'dummy', templateLanguage: 'id', apiVersion: 'v27.0',
    templateName: 'shared', secureTemplateName: 'share_link_limit_simpanan_wajib_v2' };
  let gets = 0, posts = 0;
  const gateway = createMetaBlastGateway(cfg, async (url, init) => {
    if (init.method === 'GET') {
      if (url.includes('message_templates')) gets++;
      return Response.json({ data: [{ name: cfg.secureTemplateName, status: 'APPROVED', language: 'id' }] });
    }
    posts++;
    return Response.json({ error: { code: 132001, message: 'private provider text' } }, { status: 404 });
  });
  await gateway.describe();
  await assert.rejects(gateway.send({ to: '6281234567890', kind: 'TEMPLATE', name: cfg.secureTemplateName, language: 'id',
    bodyParams: ['Budi', '19 Desember', 'https://example.invalid/demo'], buttonParam: null }), { code: 'META_132001', fatal: true });
  await gateway.describe();
  assert.equal(gets, 2);
  assert.equal(posts, 1);
});

test('secure link issuer: COPY channel with the console operator, absolute URL, member refusals vs outages', async () => {
  const { secureLinkIssuer, secureBlastAccess } = await import('../src/infrastructure/console/secure-link-blast.ts');
  const calls = [];
  const err = (code) => Object.assign(new Error(code), { code });
  const service = {
    issueLink: async (ref, op, channel) => { calls.push(['issue', ref, op.actorRef, channel]); if (ref === '2') throw err('PENDING_CONFLICT'); if (ref === '3') throw err('ACTIVATION_BLOCKED'); return { linkRef: 'a'.repeat(32), url: '/simpanan-sukarela?k=' + 'K'.repeat(43), expiresAt: 1 }; },
    revokeLink: async (ref, reason, op) => { calls.push(['revoke', ref, reason, op.actorRef]); },
    recordLinkDelivery: async (...a) => { calls.push(['delivery', ...a]); },
  };
  const issuer = secureLinkIssuer(service, 'https://smart.kkisitb2.id', { actorRef: 'console:7', branch: 'KKISI' });
  assert.equal(issuer.linkPrefix, 'https://smart.kkisitb2.id/simpanan-sukarela?k=');
  assert.equal((await issuer.issue(1)).url, 'https://smart.kkisitb2.id/simpanan-sukarela?k=' + 'K'.repeat(43));
  await assert.rejects(issuer.issue(2), (e) => e.code === 'PENDING_CONFLICT' && e.fatal === false);
  await assert.rejects(issuer.issue(3), (e) => e.code === 'ACTIVATION_BLOCKED' && e.fatal === true);
  await issuer.revoke('a'.repeat(32), 'x');
  assert.deepEqual(calls[0], ['issue', '1', 'console:7', 'COPY']);
  assert.deepEqual(calls.at(-1), ['revoke', 'a'.repeat(32), 'x', 'console:7']);
  assert.deepEqual(await secureBlastAccess(new Request('https://x/'), { PSS_PRODUCTION: '0' }), { unavailable: 'UNCONFIGURED' });
  assert.deepEqual(await secureBlastAccess(new Request('https://x/'), { PSS_PRODUCTION: '1', PSS_OPERATOR_AUTH: 'LOCAL_SYNTHETIC' }), { unavailable: 'UNCONFIGURED' });
});

test('secure operator on GET status: same ISSUE_LINK policy on the validated session, no CSRF step (regression: role 2 shown as not allowed)', async () => {
  const { secureOperator } = await import('../src/infrastructure/console/secure-link-blast.ts');
  const policy = JSON.stringify({ branchesByCompanyId: { 1: 'KKISI' }, rolesByRoleId: { 1: ['STAFF_OPERATOR', 'KOSIPA_SUPERVISOR'], 2: ['STAFF_OPERATOR', 'KOSIPA_SUPERVISOR'] },
    capabilitiesByAction: { ISSUE_LINK: ['kosipa.member.view', 'kosipa.savings.view'] } });
  const env = { PSS_PRODUCTION: '1', PSS_OPERATOR_AUTH: 'CONSOLE', PSS_OPERATOR_POLICY_JSON: policy };
  const get = new Request('https://smart.kkisitb2.id/api/kosipa/wajib-link/blast');   // a browser GET: no Origin, no JSON content type
  const caps = new Set(['kosipa.member.view', 'kosipa.savings.view']);
  const session = (roleId, capabilities = caps) => ({ ctx: { userId: 18, roleId, companyId: 1, canSwitchBranch: false }, capabilities });
  assert.deepEqual(await secureOperator(get, env, session(2)), { actorRef: 'console:18', branch: 'KKISI' }, 'monitor_admin (role 2) may issue');
  assert.equal(await secureOperator(get, env, session(5)), 'NOT_ALLOWED', 'a role outside the policy');
  assert.equal(await secureOperator(get, env, session(2, new Set(['kosipa.member.view']))), 'NOT_ALLOWED', 'missing savings view');
  assert.equal(await secureOperator(get, { ...env, PSS_OPERATOR_POLICY_JSON: '{}' }, session(2)), 'UNCONFIGURED');
});
