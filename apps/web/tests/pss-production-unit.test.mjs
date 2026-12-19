import assert from 'node:assert/strict';
import test from 'node:test';
import { loadProductionConfig, productionSecureLinkEnabled, validateFeatureDatabaseUrl } from '../src/infrastructure/public-savings/production/config.ts';
import { parseDemoEmail, withDemoEmail } from '../src/infrastructure/public-savings/production/legacy.ts';
import { createWhatsAppSender, maskMobile, normalizeIndonesianMobile, templatePayload } from '../src/infrastructure/public-savings/production/whatsapp.ts';

const KEY_A = 'ab'.repeat(32), KEY_B = 'cd'.repeat(32);
const base = { PSS_PRODUCTION: '1', APP_ENV: 'production', APP_ORIGIN: 'https://smart.kkisitb2.id', PSS_HASH_KEY: KEY_A, PSS_ENCRYPTION_KEY: KEY_B,
  DATABASE_URL_PSS: 'mysql://n1608204_nxpss:secret-pass@127.0.0.1:3307/n1608204_kkisi_pss?connection_limit=2',
  PSS_WA_PHONE_NUMBER_ID: '123456789012345', PSS_WA_ACCESS_TOKEN: 'EAAB' + 'x'.repeat(60), PSS_WA_TEMPLATE_LINK: 'kkisi_link_simpanan_wajib', PSS_WA_TEMPLATE_OTP: 'kkisi_otp' };
const wa = { phoneNumberId: '123456789012345', accessToken: 'EAAB' + 'x'.repeat(60), linkTemplate: 'kkisi_link_simpanan_wajib', otpTemplate: 'kkisi_otp', language: 'id', apiVersion: 'v21.0' };

test('the feature is off unless PSS_PRODUCTION=1, and production refuses anything incomplete', () => {
  assert.equal(productionSecureLinkEnabled({}), false);
  assert.throws(() => loadProductionConfig({}), /PSS_PRODUCTION/);
  const config = loadProductionConfig(base);
  assert.equal(config.production, true); assert.equal(config.publicOrigin, 'https://smart.kkisitb2.id'); assert.equal(config.whatsapp.linkTemplate, 'kkisi_link_simpanan_wajib');
  assert.throws(() => loadProductionConfig({ ...base, PSS_ENCRYPTION_KEY: KEY_A }), /PSS_ENCRYPTION_KEY/, 'two distinct keys');
  assert.throws(() => loadProductionConfig({ ...base, APP_ORIGIN: 'http://smart.kkisitb2.id' }), /APP_ORIGIN/);
  assert.equal(loadProductionConfig({ ...base, PSS_WA_TEMPLATE_OTP: '' }).whatsapp.otpTemplate, null, 'existing records stay readable without OTP delivery');
  assert.throws(() => loadProductionConfig({ ...base, PSS_WA_TEMPLATE_LINK: '' }), /PSS_WA_TEMPLATE_LINK/, 'number, token and link template are all or nothing');
  const noWa = Object.fromEntries(Object.entries(base).filter(([k]) => !k.startsWith('PSS_WA_')));
  assert.throws(() => loadProductionConfig(noWa), /PSS_DELIVERY/, 'production needs WhatsApp or SMTP');
  assert.equal(loadProductionConfig({ ...noWa, PSS_SMTP_HOST: 'mail.kkisitb2.id', PSS_SMTP_TLS: 'TLS', PSS_SMTP_USER: 'noreply@kkisitb2.id', PSS_SMTP_PASS: 'x', PSS_SMTP_FROM: 'noreply@kkisitb2.id' }).smtp.port, 465);
});

test('the feature database is only the production tunnel database or a loopback test database, with its own account', () => {
  assert.match(validateFeatureDatabaseUrl(base.DATABASE_URL_PSS, true), /n1608204_kkisi_pss/);
  for (const bad of ['mysql://n1608204_nxpss:p@127.0.0.1:3307/n1608204_smart_kopkar', 'mysql://n1608204_kkisi:p@127.0.0.1:3307/n1608204_kkisi_pss', 'mysql://root:p@127.0.0.1:3307/n1608204_kkisi_pss',
    'mysql://n1608204_nxpss:p@srv149.niagahoster.com:3306/n1608204_kkisi_pss', 'mysql://n1608204_nxpss:p@127.0.0.1:3307/n1608204_kkisi_pss?connection_limit=5'])
    assert.throws(() => validateFeatureDatabaseUrl(bad, true), /DATABASE_URL_PSS/, bad);
  assert.doesNotThrow(() => validateFeatureDatabaseUrl('mysql://pss_test_app:p@127.0.0.1:3326/kkisi_pss_test', false));
  assert.throws(() => validateFeatureDatabaseUrl('mysql://pss_test_app:p@127.0.0.1:3326/kkisi_staging', false));
});

test('Indonesian mobile numbers are normalised for WhatsApp and masked for display', () => {
  for (const [raw, e164] of [['0812 3456 7890', '6281234567890'], ['+62 812-3456-7890', '6281234567890'], ['812345678', '62812345678'], ['6281234567890', '6281234567890']]) assert.equal(normalizeIndonesianMobile(raw), e164, raw);
  for (const raw of ['021 8888 999', '0812', 'abc', '', null, '62212345678', '0812345678901234']) assert.equal(normalizeIndonesianMobile(raw), null, String(raw));
  assert.equal(maskMobile('6281234567890'), '+62 812-****-7890');
});

test('template payloads: link button carries the token, OTP body and copy button carry the code', () => {
  const token = 'A'.repeat(43);
  const link = templatePayload(wa, { kind: 'LINK', to: '6281234567890', memberName: 'Budi\nSantoso', expiresLabel: '3 Desember 2026 10.00 WIB', token });
  assert.equal(link.template.name, 'kkisi_link_simpanan_wajib'); assert.deepEqual(link.template.language, { code: 'id' });
  assert.deepEqual(link.template.components[0].parameters.map((p) => p.text), ['Budi Santoso', '3 Desember 2026 10.00 WIB']);
  assert.deepEqual(link.template.components[1], { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: token }] });
  assert.throws(() => templatePayload({ ...wa, otpTemplate: null }, { kind: 'OTP', to: '6281234567890', code: '012345' }), /OTP_TEMPLATE_UNCONFIGURED/);
  const otp = templatePayload(wa, { kind: 'OTP', to: '6281234567890', code: '012345' });
  assert.equal(otp.template.name, 'kkisi_otp'); assert.equal(otp.template.components[0].parameters[0].text, '012345'); assert.equal(otp.template.components[1].parameters[0].text, '012345');
  assert.throws(() => templatePayload(wa, { kind: 'OTP', to: '021888', code: '012345' }), /RECIPIENT_INVALID/);
  assert.throws(() => templatePayload(wa, { kind: 'LINK', to: '6281234567890', memberName: 'x', expiresLabel: 'y', token: 'short' }), /MESSAGE_INVALID/);
});

test('the sender posts to the Cloud API and reports Meta errors by code only', async () => {
  const calls = [];
  const ok = createWhatsAppSender(wa, async (url, init) => { calls.push({ url, init }); return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.ABC' }] }) }; });
  assert.equal(await ok.send({ kind: 'OTP', to: '6281234567890', code: '123456' }), 'wamid.ABC');
  assert.equal(calls[0].url, 'https://graph.facebook.com/v21.0/123456789012345/messages');
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${wa.accessToken}`);
  const rejected = createWhatsAppSender(wa, async () => ({ ok: false, status: 400, json: async () => ({ error: { code: 132001, message: 'Template name does not exist' } }) }));
  await assert.rejects(rejected.send({ kind: 'OTP', to: '6281234567890', code: '123456' }), (e) => e.code === 'META_132001' && !/123456/.test(e.message));
  const down = createWhatsAppSender(wa, async () => { throw new Error('ECONNRESET'); });
  await assert.rejects(down.send({ kind: 'OTP', to: '6281234567890', code: '123456' }), { code: 'UNREACHABLE' });
});

test('the private token is read once from ?k= (WhatsApp button) or #token= and removed from the address bar', async () => {
  const { consumeFragmentToken } = await import('../src/components/public-savings/client.ts');
  const token = 'T'.repeat(43);
  const replaced = [];
  const history = { replaceState: (_s, _t, url) => replaced.push(url) };
  assert.equal(consumeFragmentToken({ hash: '', pathname: '/simpanan-sukarela', search: `?k=${token}&utm=wa` }, history), token);
  assert.deepEqual(replaced, ['/simpanan-sukarela?utm=wa']);
  assert.equal(consumeFragmentToken({ hash: `#token=${token}`, pathname: '/simpanan-sukarela', search: '' }, history), token);
  assert.equal(consumeFragmentToken({ hash: `#token=${token}`, pathname: '/simpanan-sukarela', search: `?k=${token}` }, history), '', 'both forms at once are refused');
  assert.equal(consumeFragmentToken({ hash: '', pathname: '/simpanan-sukarela', search: `?k=a&k=b` }, history), '');
});

test('production HTTP accepts only the public origin and needs console operators for staff routes', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { PSS_PRODUCTION: '1', APP_ORIGIN: 'https://smart.kkisitb2.id' });
  delete process.env.PSS_OPERATOR_AUTH;
  try {
    const { handlePublicSavingsRequest } = await import('../src/infrastructure/public-savings/http.ts');
    const req = (host, extra = {}) => new Request('http://127.0.0.1:3000/api/x', { method: 'POST', headers: { host, ...extra }, body: '{}' });
    const code = async (r) => (await r.json()).error.code;
    let r = await handlePublicSavingsRequest(req('127.0.0.1:3000'), 'validate');
    assert.equal(r.status, 503); assert.equal(await code(r), 'ACTIVATION_BLOCKED');
    r = await handlePublicSavingsRequest(req('smart.kkisitb2.id', { origin: 'https://evil.example' }), 'validate');
    assert.equal(r.status, 403); assert.equal(await code(r), 'ORIGIN_REJECTED');
    r = await handlePublicSavingsRequest(req('smart.kkisitb2.id', { origin: 'https://smart.kkisitb2.id' }), 'links-create');
    assert.equal(r.status, 503); assert.equal(await code(r), 'OPERATOR_AUTHORIZATION_UNCONFIGURED');
  } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); }
});

test('the operator policy written by enable-secure-link.sh is accepted from PSS_OPERATOR_POLICY_JSON', async () => {
  const { execFileSync } = await import('node:child_process');
  const { readFileSync } = await import('node:fs');
  const script = readFileSync(new URL('../../../deploy/genesis/enable-secure-link.sh', import.meta.url), 'utf8');
  const python = script.match(/POLICY=\$\(ROLES="\$ROLES" python3 -c '([\s\S]*?)'\)/)[1];
  const json = execFileSync('python3', ['-c', python], { env: { ...process.env, ROLES: '1,2' } }).toString().trim();
  const { loadPublicSavingsOperatorPolicy } = await import('../src/infrastructure/public-savings/operator-authorization.ts');
  const policy = await loadPublicSavingsOperatorPolicy(undefined, json);
  assert.deepEqual(policy.rolesByRoleId['2'], ['STAFF_OPERATOR', 'KOSIPA_SUPERVISOR']);
  assert.equal(policy.branchesByCompanyId['1'], 'KKISI');
  assert.deepEqual(policy.capabilitiesByAction.ISSUE_LINK, ['kosipa.member.view', 'kosipa.savings.view']);
  await assert.rejects(loadPublicSavingsOperatorPolicy(undefined, '{"rolesByRoleId":{}}'), /OPERATOR_AUTHORIZATION_UNCONFIGURED/);
});

test('PSS_DEMO_OTP_EMAIL swaps the email of exactly one member and nothing else', async () => {
  assert.deepEqual(parseDemoEmail(' 3129:demo@example.com '), { memberId: 3129, email: 'demo@example.com' });
  for (const bad of [undefined, '', 'demo@example.com', '0:demo@example.com', 'abc:demo@example.com', '3129:not-an-email', '3129:a@b.c,x@y.z']) assert.equal(parseDemoEmail(bad), null, String(bad));
  const member = (id, email) => ({ id, nik: 'N' + id, name: 'M' + id, section: null, location: null, phone: null, email, status: 'AKTIVE', exited: false });
  const reader = { member: async (id) => member(id, null), search: async () => [member(1, 'a@x.id'), member(3129, null)], deductions: async () => [], openRequests: async () => 0, requestStatuses: async () => new Map() };
  assert.equal(withDemoEmail(reader, undefined), reader, 'unset: the real reader as is');
  assert.equal(withDemoEmail(reader, 'garbage'), reader, 'malformed: ignored');
  const warn = console.warn; console.warn = () => {};
  try {
    const demo = withDemoEmail(reader, '3129:demo@example.com');
    assert.equal((await demo.member(3129)).email, 'demo@example.com');
    assert.equal((await demo.member(42)).email, null);
    assert.deepEqual((await demo.search('m')).map((m) => m.email), ['a@x.id', 'demo@example.com']);
    assert.equal(demo.deductions, reader.deductions);
  } finally { console.warn = warn; }
});

test('after the .178 cutover the feature database is also accepted on the self-managed server, and only there', () => {
  const selfManaged = { APP_ENV: 'production', LEGACY_DB_PROVIDER: 'self-managed', LEGACY_DB_TRANSPORT: 'direct', LEGACY_DB_HOST: 'kkisi-mariadb', LEGACY_DB_PORT: '3306',
    LEGACY_DB_NAME: 'n1608204_smart_kopkar', LEGACY_DB_TLS: 'disabled-acknowledged', ALLOW_REMOTE_LEGACY_DB: 'true', LEGACY_DB_SERVER_HOSTNAME: 'kkisi-mariadb', LEGACY_DB_SERVER_PORT: '3306' };
  const url = 'mysql://n1608204_nxpss:p@kkisi-mariadb:3306/n1608204_kkisi_pss?connection_limit=2';
  assert.match(validateFeatureDatabaseUrl(url, true, selfManaged), /kkisi-mariadb/);
  assert.equal(loadProductionConfig({ ...base, ...selfManaged, DATABASE_URL_PSS: url }).databaseUrl, url);
  assert.match(validateFeatureDatabaseUrl(base.DATABASE_URL_PSS, true, selfManaged), /127\.0\.0\.1:3307/, 'the tunnel still works during the transition');
  for (const [bad, env] of [
    [url, { ...selfManaged, LEGACY_DB_PROVIDER: '' }],                                                        // shared hosting: no remote host
    [url, { ...selfManaged, LEGACY_DB_SERVER_HOSTNAME: 'srv149.niagahoster.com' }],                           // label cannot point at Niagahoster
    [url, { ...selfManaged, LEGACY_DB_TRANSPORT: 'ssh-tunnel', LEGACY_DB_HOST: '127.0.0.1', LEGACY_DB_PORT: '3307' }],
    ['mysql://n1608204_nxpss:p@other-db:3306/n1608204_kkisi_pss', selfManaged],                               // only LEGACY_DB_HOST
    ['mysql://n1608204_nxpss:p@kkisi-mariadb:3307/n1608204_kkisi_pss', selfManaged],                          // only LEGACY_DB_PORT
    ['mysql://n1608204_nxpss:p@kkisi-mariadb:3306/n1608204_smart_kopkar', selfManaged],                       // only the PSS database
    ['mysql://n1608204_kkisi:p@kkisi-mariadb:3306/n1608204_kkisi_pss', selfManaged],                          // never the legacy account
    ['mysql://n1608204_nxpss:p@kkisi-mariadb:3306/n1608204_kkisi_pss?connection_limit=5', selfManaged],
  ]) assert.throws(() => validateFeatureDatabaseUrl(bad, true, env), /DATABASE_URL_PSS/, `${bad} ${JSON.stringify(env.LEGACY_DB_PROVIDER)}`);
  assert.throws(() => validateFeatureDatabaseUrl(url, false, selfManaged), /DATABASE_URL_PSS/, 'outside production only loopback test databases');
});
