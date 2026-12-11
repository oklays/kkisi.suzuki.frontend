import assert from 'node:assert/strict';
import test from 'node:test';
import * as w from '../src/kosipa/wajib-link.ts';

test('MEMBER_APP_ORIGIN: bare HTTPS origin in production; anything else fails closed', () => {
  assert.equal(w.parseMemberAppOrigin('https://app.kkisitb2.id', true), 'https://app.kkisitb2.id');
  assert.equal(w.parseMemberAppOrigin('https://app.kkisitb2.id/', true), 'https://app.kkisitb2.id');
  for (const bad of [undefined, '', '  ', 'http://app.kkisitb2.id', 'https://app.kkisitb2.id/simpanan-wajib', 'https://u:p@app.kkisitb2.id', 'https://app.kkisitb2.id?x=1', 'app.kkisitb2.id', 'javascript:alert(1)'])
    assert.equal(w.parseMemberAppOrigin(bad, true), null, String(bad));
  assert.equal(w.parseMemberAppOrigin('http://127.0.0.1:3240', false), 'http://127.0.0.1:3240', 'loopback http only outside production');
  assert.equal(w.parseMemberAppOrigin('http://127.0.0.1:3240', true), null);
  assert.equal(w.wajibLink('https://app.kkisitb2.id'), 'https://app.kkisitb2.id/simpanan-wajib');
});

test('phone numbers: 08xx / +62 / 62 / 8xx normalise to 62…; invalid and empty are told apart', () => {
  for (const [raw, out] of [['0812-3456-7890', '6281234567890'], ['+62 812 3456 7890', '6281234567890'], ['6281234567890', '6281234567890'], ['(0857) 7069.7612', '6285770697612'], ['81234567890', '6281234567890']])
    assert.equal(w.normalizeIndonesianMobile(raw), out, raw);
  for (const raw of ['021-888-9999', '0812', '62212345678', '0812/0813', 'abc', '+6281234567890123']) assert.equal(w.normalizeIndonesianMobile(raw), null, raw);
  assert.equal(w.whatsappStatus('0812 3456 7890'), 'VALID');
  assert.equal(w.whatsappStatus('021 8888 999'), 'INVALID');
  for (const raw of [null, undefined, '', '   ', '0', '-', '000']) assert.equal(w.whatsappStatus(raw), 'EMPTY', String(raw));
});

test('message: {link} replaced everywhere, appended when missing; default has no personal data; wa.me encodes everything', () => {
  const link = 'https://app.kkisitb2.id/simpanan-wajib';
  assert.ok(w.DEFAULT_WAJIB_MESSAGE.includes('{link}'));
  assert.doesNotMatch(w.DEFAULT_WAJIB_MESSAGE, /\{nama\}|NIK|nomor anggota/i);
  assert.equal(w.renderWajibMessage('A {link} B {link}', link), `A ${link} B ${link}`);
  assert.equal(w.renderWajibMessage('Halo', link), `Halo\n\n${link}`);
  assert.equal(w.renderWajibMessage('   ', link), w.renderWajibMessage(w.DEFAULT_WAJIB_MESSAGE, link), 'blank -> default');
  assert.equal(w.validateTemplate(''), 'Pesan tidak boleh kosong.');
  assert.match(w.validateTemplate('x'.repeat(w.MESSAGE_MAX + 1)), /maksimal/);
  const text = 'Halo & selamat\nBaris 2 ?#=+ 😀';
  const url = w.waMeUrl(text);
  assert.equal(url, `https://wa.me/?text=${encodeURIComponent(text)}`);
  assert.equal(decodeURIComponent(new URL(url).searchParams.get('text')), text, 'round-trips exactly');
  assert.equal(w.waMeUrl('hi', '6281234567890'), 'https://wa.me/6281234567890?text=hi');
  assert.equal(w.waMeUrl('hi', '081234567890'), null, 'only a normalised number');
  assert.equal(w.waMeUrl('hi', '62212345678'), null);
});

test('filter and paging parse strictly', () => {
  assert.deepEqual(w.parseWajibLinkFilter({ q: ' Budi ', section: 'PRODUKSI', location: 'Tambun', validOnly: '1' }), { q: 'Budi', section: 'PRODUKSI', location: 'Tambun', validOnly: true });
  assert.deepEqual(w.parseWajibLinkFilter({ q: "x' OR 1=1 --;", section: 'a'.repeat(61) }), { q: '', section: '', location: '', validOnly: false }, 'unexpected text is dropped');
  assert.deepEqual(w.parsePage({ page: '3', size: '50' }), { page: 3, size: 50 });
  assert.deepEqual(w.parsePage({ page: '-1', size: '1000' }), { page: 1, size: 25 });
});

test('selection: per row, per page (with indeterminate), all filter results with exclusions, cancel', () => {
  let s = w.clearSelection();
  s = w.toggleMember(s, 1); s = w.toggleMember(s, 2);
  assert.deepEqual(s, { mode: 'ids', ids: [1, 2] });
  assert.equal(w.pageState(s, [1, 2, 3]), 'some');
  s = w.togglePage(s, [1, 2, 3]);
  assert.deepEqual(s.ids, [1, 2, 3]); assert.equal(w.pageState(s, [1, 2, 3]), 'all');
  s = w.togglePage(s, [1, 2, 3]);
  assert.deepEqual(s.ids, []); assert.equal(w.pageState(s, [1, 2, 3]), 'none');
  assert.equal(w.toggleMember({ mode: 'ids', ids: Array.from({ length: w.MAX_EXPLICIT }, (_, i) => i + 1) }, 99999).ids.length, w.MAX_EXPLICIT, 'explicit ids are bounded');

  const filter = { q: '', section: 'PRODUKSI', location: '', validOnly: false };
  let all = w.selectAllFiltered(filter);
  assert.equal(w.selectedCount(all, 1200), 1200, 'the filter, not 1200 ids, is kept');
  all = w.toggleMember(all, 7);
  assert.deepEqual(all, { mode: 'filter', filter, excluded: [7] });
  assert.equal(w.isSelected(all, 7), false); assert.equal(w.isSelected(all, 8), true);
  assert.equal(w.selectedCount(all, 1200), 1199);
  assert.equal(w.pageState(all, [7, 8]), 'some');
  all = w.togglePage(all, [7, 8]);
  assert.deepEqual(all.excluded, [], 'header checkbox re-includes the page');
  all = w.togglePage(all, [7, 8]);
  assert.deepEqual(all.excluded.sort(), [7, 8]);
  assert.deepEqual(w.clearSelection(), { mode: 'ids', ids: [] });
  assert.deepEqual(w.parseSelection({ mode: 'filter', filter: { section: 'X', q: 1 }, excluded: [3] }), { mode: 'filter', filter: { q: '', section: 'X', location: '', validOnly: false }, excluded: [3] });
  assert.equal(w.parseSelection({ mode: 'ids', ids: [1, -2] }), null);
  assert.equal(w.parseSelection({ mode: 'ids', ids: Array.from({ length: w.MAX_EXPLICIT + 1 }, (_, i) => i + 1) }), null);
  assert.equal(w.parseSelection({ mode: 'everything' }), null);
});

test('queue: invalid numbers are skipped with a reason, one member at a time, batches by cursor, ends on an empty batch', () => {
  const m = (id, whatsapp) => ({ id, name: `A${id}`, masked: '••••0000', whatsapp, phone: whatsapp === 'VALID' ? `62812000000${id}` : null });
  let q = w.startQueue({ mode: 'ids', ids: [1, 2, 3, 4] }, 4);
  assert.equal(w.needsBatch(q), true);
  q = w.addBatch(q, [m(1, 'EMPTY'), m(2, 'VALID'), m(3, 'INVALID')]);
  assert.equal(q.cursor, 3);
  let r = w.skipInvalid(q);
  assert.deepEqual(r.skipped.map((x) => x.id), [1]); q = r.state;
  assert.equal(w.currentMember(q).id, 2);
  assert.equal(q.log[0].reason, w.SKIP_REASON.EMPTY);
  q = w.markCurrent(q, 'SENT');
  r = w.skipInvalid(q); q = r.state;
  assert.deepEqual(r.skipped.map((x) => x.id), [3]);
  assert.equal(q.log.at(-1).reason, w.SKIP_REASON.INVALID);
  assert.equal(w.needsBatch(q), true);
  q = w.addBatch(q, [m(4, 'VALID')]);
  q = w.markCurrent(q, 'SKIPPED');
  assert.equal(q.log.at(-1).reason, 'Dilewati admin');
  q = w.addBatch(q, []);
  assert.equal(q.done, true);
  assert.deepEqual({ position: q.position, sent: q.sent, skipped: q.skipped }, { position: 4, sent: 1, skipped: 3 });
  assert.deepEqual(JSON.parse(JSON.stringify(q)), q, 'plain JSON (survives a refresh)');
});

test('CSV for a broadcast list: only valid numbers, formula injection neutralised', () => {
  const csv = w.wajibLinkCsv([{ name: 'Budi', phone: '6281234567890' }, { name: 'Tanpa nomor', phone: null }, { name: '=HYPERLINK("x")', phone: '6281234567891' }], 'Halo, link: https://x/simpanan-wajib');
  assert.equal(csv.rows, 2); assert.equal(csv.skipped, 1);
  const lines = csv.body.trim().split('\r\n');
  assert.equal(lines[0], 'nama,nomor_whatsapp,pesan');
  assert.match(lines[1], /^Budi,6281234567890,/);
  assert.doesNotMatch(lines[2], /^"?=/, 'no cell starts with =');
});

test('blast: MESSAGE body drops {link} (the button carries it); template variables; URL button parameter', () => {
  assert.equal(w.blastMessageBody('Halo.\n\n{link}\n\nTerima kasih.'), 'Halo.\n\nTerima kasih.');
  assert.equal(w.blastMessageBody('Halo {link} ya'), 'Halo  ya');
  assert.ok(!w.blastMessageBody('').includes('{link}'), 'empty -> default text without the placeholder');
  assert.ok(w.BLAST_BUTTON_TEXT.length <= 20, 'WhatsApp cta_url button text max 20');
  assert.deepEqual(w.templateVariables('Halo {{1}}, berlaku {{2}} WIB {{1}}'), [1, 2]);
  assert.deepEqual(w.templateVariables(null), []);
  const link = 'https://app.kkisitb2.id/simpanan-wajib';
  assert.deepEqual(w.urlButtonParameter('{{3}}', link), { ok: true, parameter: link }, 'whole-URL variable');
  assert.deepEqual(w.urlButtonParameter('https://app.kkisitb2.id/{{1}}', link), { ok: true, parameter: 'simpanan-wajib' }, 'suffix variable');
  assert.deepEqual(w.urlButtonParameter('https://app.kkisitb2.id/simpanan-wajib', link), { ok: true, parameter: null }, 'static URL equal to the link');
  assert.deepEqual(w.urlButtonParameter('https://app.kkisitb2.id/beranda', link), { ok: false }, 'a static URL elsewhere would send members to the wrong page');
  assert.deepEqual(w.urlButtonParameter('https://other.example/{{1}}', link), { ok: false }, 'another host cannot carry this link');
  assert.deepEqual(w.urlButtonParameter('https://app.kkisitb2.id/{{1}}/x', link), { ok: false }, 'placeholder must be last');
  assert.equal(w.templateParam('  Budi\n\tSantoso    Jr '), 'Budi Santoso Jr');
});

test('blast: deadline is a real WIB date from today up to a year ahead', () => {
  const now = new Date('2026-12-11T18:30:00Z');   // 12 Dec 01:30 WIB
  assert.equal(w.wibDate(now), '2026-12-12');
  assert.equal(w.blastDeadlineLabel('2026-12-31', now), '31 Desember 2026, 23.59');
  assert.equal(w.blastDeadlineLabel('2026-12-12', now), '12 Desember 2026, 23.59');
  for (const bad of ['2026-12-11', '2026-02-30', '2028-01-01', '31-12-2026', '', null, 20261231]) assert.equal(w.blastDeadlineLabel(bad, now), null, String(bad));
});
