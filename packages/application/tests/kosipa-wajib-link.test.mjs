import assert from 'node:assert/strict';
import test from 'node:test';
import { exportWajibLinkCsv, listWajibLinkMembers, recordWajibLinkEvent, resolveWajibLinkBatch, wajibLinkOptions } from '../src/kosipa/wajib-link.ts';

const ROWS = [
  { id: 11, name: 'Budi Santoso', nik: 'K0000011', section: 'PRODUKSI', location: 'TAMBUN', phone: '0812-3456-7890', wajibAmount: '150000.00' },
  { id: 12, name: 'Sari', nik: 'K0000012', section: 'GUDANG', location: 'TAMBUN', phone: null, wajibAmount: null },
  { id: 13, name: 'Tono', nik: 'K0000013', section: 'GUDANG', location: 'CIKARANG', phone: '021 888 999', wajibAmount: '100000.00' },
];
function ports() {
  const audit = [];
  const calls = { batch: [] };
  return {
    audit, calls,
    ports: {
      reader: {
        list: async () => ({ rows: ROWS, total: 3, validTotal: 1 }),
        options: async () => ({ sections: ['GUDANG', 'PRODUKSI'], locations: ['TAMBUN'] }),
        batch: async (selection, afterId, limit) => { calls.batch.push({ selection, afterId, limit }); return ROWS.filter((r) => r.id > afterId).slice(0, limit); },
      },
      status: { lastOutcomes: async () => new Map([[11, { outcome: 'SENT', at: '2026-12-01T03:00:00.000Z' }]]) },
      audit: { append: async (e) => { audit.push(e); } },
      now: () => new Date('2026-12-01T05:00:00Z'),
    },
  };
}
const actor = (...caps) => ({ userId: 7, capabilities: new Set(caps), requestId: 'req-1' });
const VIEW = ['kosipa.savings.view', 'kosipa.member.view'];

test('member list needs savings AND member view; it carries masks and the WhatsApp status, never a raw number', async () => {
  const p = ports();
  await assert.rejects(listWajibLinkMembers(p.ports, actor('kosipa.savings.view'), {}), { code: 'FORBIDDEN' });
  assert.equal(p.audit.at(-1).action, 'kosipa.wajib_link.denied');
  const list = await listWajibLinkMembers(p.ports, actor(...VIEW), { page: '1', size: '25' });
  assert.deepEqual(list.items.map((i) => i.whatsapp), ['VALID', 'EMPTY', 'INVALID']);
  assert.equal(list.items[0].maskedNik, '••••0011');
  assert.deepEqual(list.items[0].lastShare, { outcome: 'SENT', at: '2026-12-01T03:00:00.000Z' });
  const json = JSON.stringify(list);
  assert.doesNotMatch(json, /81234567890|0812-3456|888 999|K0000011/, 'no raw phone or NIK leaves the server');
  assert.deepEqual(await wajibLinkOptions(p.ports, actor(...VIEW)), { sections: ['GUDANG', 'PRODUKSI'], locations: ['TAMBUN'] });
});

test('queue batch returns the normalised number only for the selection, bounded', async () => {
  const p = ports();
  const { members } = await resolveWajibLinkBatch(p.ports, actor(...VIEW), { selection: { mode: 'ids', ids: [11, 12] }, cursor: 0, limit: 10 });
  assert.equal(members[0].phone, '6281234567890');
  assert.equal(members[1].phone, null); assert.equal(members[1].whatsapp, 'EMPTY');
  await assert.rejects(resolveWajibLinkBatch(p.ports, actor(...VIEW), { selection: { mode: 'ids', ids: [1] }, cursor: 0, limit: 500 }), { code: 'FILTER_INVALID' });
  await assert.rejects(resolveWajibLinkBatch(p.ports, actor(...VIEW), { selection: { mode: 'nope' } }), { code: 'FILTER_INVALID' });
  await assert.rejects(resolveWajibLinkBatch(p.ports, actor('kosipa.loan.view'), { selection: { mode: 'ids', ids: [11] } }), { code: 'FORBIDDEN' });
});

test('events: copy/share need savings view; sent/skipped are audited per member without phone or name', async () => {
  const p = ports();
  await recordWajibLinkEvent(p.ports, actor('kosipa.savings.view'), { event: 'copy' });
  assert.deepEqual([p.audit[0].action, p.audit[0].subjectType, p.audit[0].subjectId], ['kosipa.wajib_link.copy', 'wajib_link', 'link:simpanan-wajib']);
  await recordWajibLinkEvent(p.ports, actor(...VIEW), { event: 'sent', memberId: 11 });
  await recordWajibLinkEvent(p.ports, actor(...VIEW), { event: 'skipped', memberId: 12, reason: 'EMPTY' });
  assert.deepEqual(p.audit.slice(1).map((e) => [e.action, e.subjectId, e.detail]), [
    ['kosipa.wajib_link.sent', 'member:11', { channel: 'wa_me' }],
    ['kosipa.wajib_link.skipped', 'member:12', { channel: 'wa_me', reason: 'EMPTY' }],
  ]);
  assert.doesNotMatch(JSON.stringify(p.audit), /0812|6281|Budi|Sari/);
  await assert.rejects(recordWajibLinkEvent(p.ports, actor(...VIEW), { event: 'skipped', memberId: 12 }), { code: 'FILTER_INVALID' }, 'skip needs a reason');
  await assert.rejects(recordWajibLinkEvent(p.ports, actor(...VIEW), { event: 'delete', memberId: 12 }), { code: 'FILTER_INVALID' });
  await assert.rejects(recordWajibLinkEvent(p.ports, actor('kosipa.savings.view'), { event: 'sent', memberId: 11 }), { code: 'FORBIDDEN' });
});

test('CSV export: export allow-list only, valid numbers only, audited with counts (no phone)', async () => {
  const p = ports();
  const body = { selection: { mode: 'filter', filter: { section: 'GUDANG' }, excluded: [] }, template: 'Halo, silakan buka {link}' };
  await assert.rejects(exportWajibLinkCsv(p.ports, actor(...VIEW), body, 'https://app.kkisitb2.id/simpanan-wajib'), { code: 'FORBIDDEN' });
  assert.equal(p.audit.at(-1).action, 'kosipa.wajib_link.denied');
  const file = await exportWajibLinkCsv(p.ports, actor(...VIEW, 'kosipa.report.export'), body, 'https://app.kkisitb2.id/simpanan-wajib');
  assert.equal(file.filename, 'link-simpanan-wajib-2026-12-01.csv');
  const lines = file.body.trim().split('\r\n');
  assert.equal(lines.length, 2, 'header + the one valid number');
  assert.match(lines[1], /^Budi Santoso,6281234567890,Halo\. silakan buka https:\/\/app\.kkisitb2\.id\/simpanan-wajib$|^Budi Santoso,6281234567890,"Halo, silakan buka https:\/\/app\.kkisitb2\.id\/simpanan-wajib"$/);
  const audit = p.audit.at(-1);
  assert.equal(audit.action, 'kosipa.wajib_link.export');
  assert.deepEqual(audit.detail, { mode: 'filter', rows: 1, skipped: 2, format: 'csv' });
  await assert.rejects(exportWajibLinkCsv(p.ports, actor(...VIEW, 'kosipa.report.export'), { ...body, template: '' }, 'x'), { code: 'FILTER_INVALID' });
});

// ------------------------------------------------------------------------------------------------------------------- blast
const LINK = 'https://app.kkisitb2.id/simpanan-wajib';
const TEMPLATE = { name: 'share_link_limit_simpanan_wajib', language: 'id', status: 'APPROVED', category: 'UTILITY', header: 'Ajukan Kenaikan',
  body: 'Halo Bapak/Ibu {{1}}. Tautan berlaku hingga {{2}} WIB', buttonText: 'Ajukan Kenaikan Limit', buttonUrl: '{{3}}' };
function blastPorts({ template = TEMPLATE, fail = {}, allowed = true, test: testRecipients = null } = {}) {
  const p = ports();
  const sent = [];
  p.ports.blast = {
    gateway: {
      describe: async () => ({ sender: '+62 819-7643-968', template }),
      send: async (m) => { if (fail[m.to]) throw fail[m.to]; sent.push(m); return { messageId: `wamid.X${sent.length}==` }; },
    },
    mayBlast: () => allowed, testRecipients, sleep: async () => undefined, pauseMs: 0,
  };
  return { ...p, sent };
}
const BODY = { selection: { mode: 'ids', ids: [11, 12, 13] }, cursor: 0, limit: 10, text: 'Halo {link}', mode: 'TEMPLATE', deadline: '2026-12-31', resend: true };

test('blast status: needs list capabilities, then the deployment allow-list; reports the mode and never member data', async () => {
  const { wajibBlastStatus } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts();
  await assert.rejects(wajibBlastStatus(p.ports, actor('kosipa.savings.view'), LINK), { code: 'FORBIDDEN' });
  assert.deepEqual(await wajibBlastStatus({ ...p.ports, blast: null }, actor(...VIEW), LINK), { available: false, reason: 'UNCONFIGURED' });
  assert.deepEqual(await wajibBlastStatus(blastPorts({ allowed: false }).ports, actor(...VIEW), LINK), { available: false, reason: 'NOT_ALLOWED' });
  const s = await wajibBlastStatus(p.ports, actor(...VIEW), LINK);
  assert.equal(s.mode, 'TEMPLATE'); assert.equal(s.needsDeadline, true); assert.equal(s.sender, '+62 819-7643-968');
  assert.equal(s.template.buttonUrl, undefined, 'the button URL pattern stays on the server');
  const pending = await wajibBlastStatus(blastPorts({ template: { ...TEMPLATE, status: 'PENDING' } }).ports, actor(...VIEW), LINK);
  assert.equal(pending.mode, 'MESSAGE'); assert.equal(pending.needsDeadline, false);
  const misfit = await wajibBlastStatus(blastPorts({ template: { ...TEMPLATE, buttonUrl: 'https://elsewhere.example/{{1}}' } }).ports, actor(...VIEW), LINK);
  assert.deepEqual([misfit.available, misfit.reason], [false, 'TEMPLATE_UNSUPPORTED']);
});

test('blast TEMPLATE: name + deadline in the body, the link in the button; invalid numbers skipped; audit without phone or name', async () => {
  const { sendWajibBlastBatch } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts();
  const out = await sendWajibBlastBatch(p.ports, actor(...VIEW), BODY, LINK);
  assert.deepEqual(out.results.map((r) => [r.id, r.outcome, r.reason]), [[11, 'SENT', undefined], [12, 'SKIPPED', 'EMPTY'], [13, 'SKIPPED', 'INVALID']]);
  assert.deepEqual([out.cursor, out.done, out.halted], [13, true, null]);
  assert.deepEqual(p.sent, [{ to: '6281234567890', kind: 'TEMPLATE', name: TEMPLATE.name, language: 'id', bodyParams: ['Budi Santoso', '31 Desember 2026, 23.59'], buttonParam: LINK }]);
  assert.deepEqual(p.audit.map((e) => [e.action, e.subjectId, e.detail]), [
    ['kosipa.wajib_link.sent', 'member:11', { channel: 'api_co_id', mode: 'template', ref: 'wamid.X1' }],
    ['kosipa.wajib_link.skipped', 'member:12', { channel: 'api_co_id', reason: 'EMPTY' }],
    ['kosipa.wajib_link.skipped', 'member:13', { channel: 'api_co_id', reason: 'INVALID' }],
  ]);
  assert.doesNotMatch(JSON.stringify(p.audit), /0812|6281|Budi|Sari|Tono/);
  await assert.rejects(sendWajibBlastBatch(p.ports, actor(...VIEW), { ...BODY, deadline: '2026-11-30' }, LINK), { code: 'BLAST_DEADLINE_INVALID' });
  await assert.rejects(sendWajibBlastBatch(p.ports, actor(...VIEW), { ...BODY, mode: 'MESSAGE' }, LINK), { code: 'BLAST_MODE_CHANGED' });
  await assert.rejects(sendWajibBlastBatch(p.ports, actor(...VIEW), { ...BODY, limit: 11 }, LINK), { code: 'FILTER_INVALID' });
  await assert.rejects(sendWajibBlastBatch(blastPorts({ allowed: false }).ports, actor(...VIEW), BODY, LINK), { code: 'FORBIDDEN' });
});

test('blast MESSAGE (template not approved): admin text without {link} + cta_url button to the link', async () => {
  const { sendWajibBlastBatch } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts({ template: null });
  p.ports.blast.channel = 'meta';
  await sendWajibBlastBatch(p.ports, actor(...VIEW), { ...BODY, mode: 'MESSAGE', text: 'Halo anggota.\n\n{link}\n\nTerima kasih.' }, LINK);
  assert.equal(p.audit[0].detail.channel, 'meta', 'audit names the provider');
  assert.deepEqual(p.sent, [{ to: '6281234567890', kind: 'MESSAGE', body: 'Halo anggota.\n\nTerima kasih.', buttonText: 'Ajukan Kenaikan', url: LINK }]);
});

test('blast guards: recent SENT skipped unless resend, test mode, per-member failure continues, gateway failure halts', async () => {
  const { sendWajibBlastBatch, BlastGatewayError } = await import('../src/kosipa/wajib-link.ts');
  // ports().status says member 11 was SENT at 03:00Z and now is 05:00Z -> within 24 h.
  let p = blastPorts();
  let out = await sendWajibBlastBatch(p.ports, actor(...VIEW), { ...BODY, resend: false }, LINK);
  assert.equal(out.results[0].reason, 'RECENT'); assert.equal(p.sent.length, 0);
  assert.ok(!p.audit.some((e) => e.subjectId === 'member:11'), 'a RECENT skip does not overwrite the permanent status');
  p = blastPorts({ test: new Set(['6289999999999']) });
  out = await sendWajibBlastBatch(p.ports, actor(...VIEW), BODY, LINK);
  assert.equal(out.results[0].reason, 'NOT_TEST_RECIPIENT'); assert.equal(p.sent.length, 0);
  p = blastPorts({ fail: { '6281234567890': new BlastGatewayError('HTTP_400') } });
  out = await sendWajibBlastBatch(p.ports, actor(...VIEW), BODY, LINK);
  assert.deepEqual([out.results[0].outcome, out.results[0].reason, out.halted, out.results.length], ['FAILED', 'HTTP_400', null, 3]);
  assert.deepEqual(p.audit[0].detail, { channel: 'api_co_id', mode: 'template', code: 'HTTP_400' });
  assert.equal(p.audit[0].action, 'kosipa.wajib_link.failed');
  p = blastPorts({ fail: { '6281234567890': new BlastGatewayError('HTTP_401', true) } });
  out = await sendWajibBlastBatch(p.ports, actor(...VIEW), BODY, LINK);
  assert.deepEqual([out.halted, out.done, out.cursor, out.results.length], ['HTTP_401', false, 11, 1]);
  const throttled = blastPorts();
  throttled.ports.blast.throttle = { consume: () => ({ allowed: false, retryAfterSec: 30 }) };
  await assert.rejects(sendWajibBlastBatch(throttled.ports, actor(...VIEW), BODY, LINK), { code: 'BLAST_RATE_LIMITED' });
});

// ------------------------------------------------------------------------------------------- blast with personal secure links
const PREFIX = 'https://smart.kkisitb2.id/simpanan-sukarela?k=';
const TOKEN = 'T'.repeat(43);
function issuerFake({ refuse = {}, fatal = null } = {}) {
  const log = [];
  return { log, issuer: {
    linkPrefix: PREFIX,
    issue: async (id) => { log.push(['issue', id]); if (fatal) throw fatal; if (refuse[id]) throw refuse[id]; return { linkRef: `ref${id}`, url: `${PREFIX}${TOKEN}`, expiresAt: Date.parse('2026-12-13T10:41:00Z') }; },
    delivered: async (ref, status, providerRef, error) => { log.push(['delivered', ref, status, error]); },
    revoke: async (ref) => { log.push(['revoke', ref]); },
  } };
}
const SECURE_BODY = { selection: { mode: 'ids', ids: [11, 12, 13] }, cursor: 0, limit: 10, linkKind: 'SECURE', mode: 'MESSAGE', resend: true };

test('blast SECURE (template not approved): one personal link per member, cta_url to it, delivery reported, audit tagged secure', async () => {
  const { sendWajibBlastBatch, wajibBlastStatus } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts();
  const f = issuerFake();
  const s = await wajibBlastStatus(p.ports, actor(...VIEW), LINK, { issuer: f.issuer });
  assert.deepEqual(s.secure, { available: true, mode: 'MESSAGE', template: null });
  assert.deepEqual((await wajibBlastStatus(p.ports, actor(...VIEW), LINK, { unavailable: 'NOT_ALLOWED' })).secure, { available: false, reason: 'NOT_ALLOWED' });
  const out = await sendWajibBlastBatch(p.ports, actor(...VIEW), SECURE_BODY, LINK, { issuer: f.issuer });
  assert.deepEqual(out.results.map((r) => [r.id, r.outcome]), [[11, 'SENT'], [12, 'SKIPPED'], [13, 'SKIPPED']]);
  assert.deepEqual(f.log, [['issue', 11], ['delivered', 'ref11', 'SENT', null]], 'members without a valid number get no link at all');
  assert.equal(p.sent[0].kind, 'MESSAGE'); assert.equal(p.sent[0].url, `${PREFIX}${TOKEN}`);
  assert.match(p.sent[0].body, /OTP.*WhatsApp/);
  assert.doesNotMatch(p.sent[0].body, /email/i);
  assert.match(p.sent[0].body, /Halo Bapak\/Ibu Budi Santoso\.[\s\S]*berlaku hingga 13 Desember 2026, 17\.41 WIB/);
  assert.deepEqual(p.audit[0].detail, { channel: 'api_co_id', link: 'secure', mode: 'message', ref: 'wamid.X1' });
  assert.doesNotMatch(JSON.stringify(p.audit), /TTTT|Budi/, 'no token or name in the audit');
});

test('blast SECURE: refused member skipped, failed send revokes the link, service outage halts, operator grant required', async () => {
  const { sendWajibBlastBatch, SecureLinkRefused, BlastGatewayError } = await import('../src/kosipa/wajib-link.ts');
  let p = blastPorts(), f = issuerFake({ refuse: { 11: new SecureLinkRefused('PENDING_CONFLICT') } });
  let out = await sendWajibBlastBatch(p.ports, actor(...VIEW), SECURE_BODY, LINK, { issuer: f.issuer });
  assert.deepEqual([out.results[0].outcome, out.results[0].reason, p.sent.length], ['SKIPPED', 'PENDING_CONFLICT', 0]);
  p = blastPorts({ fail: { '6281234567890': new BlastGatewayError('META_131026') } }); f = issuerFake();
  out = await sendWajibBlastBatch(p.ports, actor(...VIEW), SECURE_BODY, LINK, { issuer: f.issuer });
  assert.deepEqual(f.log, [['issue', 11], ['delivered', 'ref11', 'FAILED', 'META_131026'], ['revoke', 'ref11']], 'an unsent link does not stay active');
  p = blastPorts(); f = issuerFake({ fatal: new SecureLinkRefused('ACTIVATION_BLOCKED', true) });
  out = await sendWajibBlastBatch(p.ports, actor(...VIEW), SECURE_BODY, LINK, { issuer: f.issuer });
  assert.deepEqual([out.halted, out.results.length], ['ACTIVATION_BLOCKED', 1]);
  await assert.rejects(sendWajibBlastBatch(blastPorts().ports, actor(...VIEW), SECURE_BODY, LINK, { unavailable: 'NOT_ALLOWED' }), { code: 'FORBIDDEN' });
  await assert.rejects(sendWajibBlastBatch(blastPorts().ports, actor(...VIEW), SECURE_BODY, LINK, { unavailable: 'UNCONFIGURED' }), { code: 'BLAST_SECURE_UNAVAILABLE' });
  await assert.rejects(sendWajibBlastBatch(blastPorts().ports, actor(...VIEW), SECURE_BODY, LINK), { code: 'BLAST_SECURE_UNAVAILABLE' });
});

test('blast SECURE with an approved template: name + expiry in the body, the token as the URL button suffix', async () => {
  const { sendWajibBlastBatch, resolveSecurePlan } = await import('../src/kosipa/wajib-link.ts');
  const secureTemplate = { name: 'kkisi_link_pribadi_simpanan_wajib', language: 'id', status: 'APPROVED', category: 'UTILITY', header: null,
    body: 'Halo {{1}}, link berlaku hingga {{2}} WIB', buttonText: 'Buka link', buttonUrl: `${PREFIX}{{1}}` };
  assert.equal(resolveSecurePlan({ ...secureTemplate, buttonUrl: 'https://app.kkisitb2.id/simpanan-wajib' }, PREFIX).mode, null, 'a static button cannot carry a token');
  const p = blastPorts();
  p.ports.blast.gateway.describe = async () => ({ sender: '+62 819-7643-968', template: TEMPLATE, secureTemplate });
  const f = issuerFake();
  await sendWajibBlastBatch(p.ports, actor(...VIEW), { ...SECURE_BODY, mode: 'TEMPLATE' }, LINK, { issuer: f.issuer });
  assert.deepEqual(p.sent[0], { to: '6281234567890', kind: 'TEMPLATE', name: 'kkisi_link_pribadi_simpanan_wajib', language: 'id', bodyParams: ['Budi Santoso', '13 Desember 2026, 17.41'], buttonParam: TOKEN });
});

const inlineV2 = {
  name: 'share_link_limit_simpanan_wajib_v2', language: 'id', status: 'APPROVED', category: 'MARKETING',
  header: 'Ajukan Kenaikan Limit Simpanan Wajib Anda Sekarang !!!',
  body: 'Halo Bapak/Ibu {{1}}.\nSilakan buka tautan pribadi Anda\n\n{{3}}\n\nTautan berlaku hingga {{2}} WIB',
  buttonUrl: null, buttonText: null,
};
test('secure v2 sends the full link as positional body parameter 3, with no button or token in the status/audit', async () => {
  const { sendWajibBlastBatch, wajibBlastStatus } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts(), f = issuerFake();
  p.ports.blast.gateway.describe = async () => ({ sender: 'Koperasi', template: TEMPLATE, secureTemplate: inlineV2 });
  const status = await wajibBlastStatus(p.ports, actor(...VIEW), LINK, { issuer: f.issuer });
  assert.equal(status.secure.mode, 'TEMPLATE');
  const result = await sendWajibBlastBatch(p.ports, actor(...VIEW), { ...SECURE_BODY, mode: 'TEMPLATE' }, LINK, { issuer: f.issuer });
  assert.deepEqual(p.sent, [{ kind: 'TEMPLATE', name: inlineV2.name, language: 'id', to: '6281234567890',
    bodyParams: ['Budi Santoso', '13 Desember 2026, 17.41', PREFIX + TOKEN], buttonParam: null }]);
  assert.doesNotMatch(JSON.stringify([status, result, p.audit]), /TTTT|simpanan-sukarela\?k=/);
});

test('only the expected secure v2 body may carry the private URL, and never in shared mode', async () => {
  const { resolveBlastPlan, resolveSecurePlan } = await import('../src/kosipa/wajib-link.ts');
  assert.equal(resolveBlastPlan(inlineV2, LINK).mode, null);
  for (const bad of [{ name: 'other' }, { header: '{{1}}' }, { buttonUrl: PREFIX + '{{1}}' },
    { body: '{{1}} {{2}}' }, { body: '{{1}} {{2}}\n{{3}} {{4}}' }, { body: '{{1}} {{2}}\nhttps://other.example/?q={{3}}' },
    { body: '{{1}} {{2}}\n{{3}}\n{{3}}' }]) {
    assert.equal(resolveSecurePlan({ ...inlineV2, ...bad }, PREFIX).mode, null);
  }
});

test('secure v3 keeps the full URL in the third slot and halts after the first template rejection', async () => {
  const { sendWajibBlastBatch, BlastGatewayError } = await import('../src/kosipa/wajib-link.ts');
  const p = blastPorts(), f = issuerFake();
  const secureTemplate = { ...inlineV2, name: 'share_link_limit_simpanan_wajib_v3',
    body: 'Halo {{1}}, tautan berlaku hingga {{2}} WIB.\n\n{{3}}\n\nIkuti petunjuk verifikasi di layar.' };
  p.ports.blast.gateway.describe = async () => ({ sender: 'Koperasi', template: TEMPLATE, secureTemplate });
  const calls = [];
  p.ports.blast.gateway.send = async m => { calls.push(m); throw new BlastGatewayError('META_132001', true); };
  const out = await sendWajibBlastBatch(p.ports, actor(...VIEW), { ...SECURE_BODY, mode: 'TEMPLATE' }, LINK, { issuer: f.issuer });
  assert.equal(out.halted, 'META_132001');
  assert.equal(out.results.length, 1);
  assert.deepEqual(calls, [{ to: '6281234567890', kind: 'TEMPLATE', name: secureTemplate.name, language: 'id',
    bodyParams: ['Budi Santoso', '13 Desember 2026, 17.41', PREFIX + TOKEN], buttonParam: null }]);
  assert.deepEqual(f.log, [['issue', 11], ['delivered', 'ref11', 'FAILED', 'META_132001'], ['revoke', 'ref11']]);
  assert.doesNotMatch(JSON.stringify([out, p.audit]), /TTTT|simpanan-sukarela\?k=/);
});
