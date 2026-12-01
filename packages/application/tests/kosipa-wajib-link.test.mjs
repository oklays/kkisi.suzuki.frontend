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
