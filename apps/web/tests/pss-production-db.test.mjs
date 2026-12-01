// Production secure link (spec public-simpanan-sukarela/22) against a REAL MariaDB 10.11 feature database (opt-in):
//   PSS_PROD_DB_TEST=1 PSS_PROD_TEST_URL=mysql://pss_test_app:<pw>@127.0.0.1:3326/kkisi_pss_test node --experimental-strip-types --test tests/pss-production-db.test.mjs
// The test account holds SELECT, INSERT, UPDATE only (the production grant). Legacy reads, the KOSIPA intake and WhatsApp/email are recording fakes.
import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';

const enabled = process.env.PSS_PROD_DB_TEST === '1' && !!process.env.PSS_PROD_TEST_URL;
const { createProductionSecureLinkService } = await import('../src/infrastructure/public-savings/production/service.ts');

let clock = Date.UTC(2026, 11, 1, 3, 0, 0);          // 1 Dec 2026 10:00 WIB
const advance = (ms) => { clock += ms; };
let nextMember = 5000 + Math.floor(Math.random() * 100000) * 10;

function world({ whatsappOtp = true } = {}) {
  const memberId = ++nextMember;
  const state = {
    members: new Map([[memberId, { id: memberId, nik: `K${memberId}`, name: 'Budi Santoso', section: 'Produksi Assembling', location: 'Tambun', phone: '0812 3456 7890', email: 'budi@example.co.id', status: 'AKTIVE', exited: false }]]),
    deductions: [{ type: 'SIMPANAN WAJIB', amount: '150000.00', status: 1 }, { type: 'SIMPANAN SUKARELA', amount: '50000.00', status: 1 }],
    open: 0, statuses: new Map(), intakeCalls: [], intakeFailNext: false, wa: [], waFail: false, emails: [],
  };
  const legacy = {
    member: async (id) => state.members.get(id) ?? null,
    deductions: async () => state.deductions,
    openRequests: async () => state.open,
    search: async (q) => [...state.members.values()].filter((m) => m.name.toLowerCase().includes(q.toLowerCase())),
    requestStatuses: async (docs) => new Map(docs.filter((d) => state.statuses.has(d)).map((d) => [d, state.statuses.get(d)])),
  };
  const intake = { async submit(input) {
    state.intakeCalls.push(input);
    if (state.intakeFailNext) { state.intakeFailNext = false; state.open = 1; throw Object.assign(new Error('BUSY_RETRY'), { code: 'BUSY_RETRY' }); }
    state.open = 1;
    return { docNo: `PPS-MBL-20261201-${input.clientKey.slice(4, 12).toUpperCase()}` };
  } };
  const whatsapp = { async send(message) { if (state.waFail) throw new Error('META_131026'); state.wa.push(message); return `wamid.${state.wa.length}`; } };
  const email = { async deliver(message) { state.emails.push(message); } };
  const service = createProductionSecureLinkService({
    config: { databaseUrl: process.env.PSS_PROD_TEST_URL, production: false, publicOrigin: 'https://smart.kkisitb2.id', hashKey: '11'.repeat(32), encryptionKeyHex: '22'.repeat(32), whatsapp: null, smtp: null },
    legacy, intake, whatsapp, email, whatsappOtp, clock: () => clock,
  });
  return { memberId, state, service };
}
const tokenOf = (url) => new URL(url, 'https://x').searchParams.get('k');
async function signature() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="white"/><path d="M20 80 C 80 10, 140 110, 200 40 S 280 90, 300 30" stroke="black" stroke-width="6" fill="none"/></svg>';
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}
async function verified(w, token) {
  const challenge = await w.service.requestChallenge(token);
  const code = w.state.wa.at(-1)?.code ?? w.state.emails.at(-1)?.code;
  return (await w.service.verifyChallenge(token, challenge.challengeRef, code)).proof;
}
async function submission(w, token, proof, amount = '200000') {
  const validated = await w.service.validate(token, proof);
  const f = validated.form;
  return { amountRupiah: amount, sectionId: f.sectionId, startMonth: String(f.requestedPeriod.month), startYear: String(f.requestedPeriod.year), consentVersion: f.consentVersion,
    formVersion: f.formVersion, reviewFingerprint: f.reviewFingerprint, consent: true, signature: await signature(), idempotencyKey: 'idem-' + crypto.randomUUID() };
}

test('the production reader preserves a missing payroll deduction instead of converting it to zero', async () => {
  const { createLegacyReader } = await import('../src/infrastructure/public-savings/production/legacy.ts');
  const reader = createLegacyReader({ async $queryRaw(query) {
    assert.doesNotMatch(query.sql, /COALESCE\(potongan_payroll/i);
    return [{ type: 'SIMPANAN WAJIB', amount: null, status: '1' }];
  } });
  assert.deepEqual(await reader.deductions('SYN123'), [{ type: 'SIMPANAN WAJIB', amount: null, status: 1 }]);
});

test('issue -> WhatsApp link -> OTP -> current Wajib first -> submit through KOSIPA intake -> receipt and PDF', { skip: !enabled }, async () => {
  const w = world();
  try {
    const issued = await w.service.issueLink(String(w.memberId), { actorRef: 'console:7', branch: '1' }, 'WHATSAPP');
    assert.equal(issued.delivery.status, 'SENT');
    assert.equal(issued.delivery.destination, '+62 812-****-7890');
    const token = tokenOf(issued.url);
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(w.state.wa[0].kind, 'LINK'); assert.equal(w.state.wa[0].to, '6281234567890'); assert.equal(w.state.wa[0].token, token);

    assert.deepEqual(await w.service.validate(token), {
      state: 'VERIFICATION_REQUIRED', savingsType: 'SIMPANAN WAJIB', currentDeduction: '150000',
      contact: { channel: 'WHATSAPP', destination: '+62 812-****-7890' },
    }, 'before OTP expose the current Wajib deduction and existing masked destination only');
    w.state.deductions[0].amount = '175000.00';
    assert.equal((await w.service.validate(token)).currentDeduction, '175000', 'read the active deduction each time an existing link is opened');
    w.state.deductions[0].status = 0;
    assert.equal((await w.service.validate(token)).currentDeduction, undefined, 'an inactive deduction cannot be previewed');
    w.state.deductions[0].status = 1;
    w.state.deductions[0].amount = null;
    assert.equal((await w.service.validate(token)).currentDeduction, undefined, 'an unknown amount cannot appear as Rp0');
    w.state.deductions[0].amount = '0.00';
    assert.equal((await w.service.validate(token)).currentDeduction, '0', 'a recorded zero remains visible');
    w.state.deductions[0].amount = '150000.00';
    const member = w.state.members.get(w.memberId);
    member.exited = true;
    assert.equal((await w.service.validate(token)).currentDeduction, undefined, 'an inactive member cannot be previewed');
    member.exited = false;

    const challenge = await w.service.requestChallenge(token);
    assert.equal(challenge.channel, 'WHATSAPP');
    const code = w.state.wa.at(-1).code;
    await assert.rejects(w.service.verifyChallenge(token, challenge.challengeRef, code === '000000' ? '111111' : '000000'), { code: 'OTP_INVALID' });
    const { proof } = await w.service.verifyChallenge(token, challenge.challengeRef, code);
    await assert.rejects(w.service.verifyChallenge(token, challenge.challengeRef, code), (e) => /CHALLENGE_USED|CHALLENGE_INVALID/.test(e.code), 'OTP is single use');

    const ready = await w.service.validate(token, proof);
    assert.equal(ready.state, 'READY');
    assert.equal(ready.form.originalDeduction, '150000');
    assert.equal(ready.form.policy.minAmount, '151000', 'Wajib may only go up');
    assert.deepEqual(ready.form.requestedPeriod, { year: 2027, month: 1 });

    const body = await submission(w, token, proof);
    await assert.rejects(w.service.submit(token, proof, { ...body, amountRupiah: '150000' }), { code: 'AMOUNT_OUT_OF_RANGE' });
    const receipt = await w.service.submit(token, proof, body);
    assert.equal(w.state.intakeCalls.length, 1);
    assert.deepEqual(w.state.intakeCalls[0], { memberId: w.memberId, nik: `K${w.memberId}`, savingsType: 'SIMPANAN WAJIB', requestedRp: 200000, clientKey: `pss-${issued.linkRef}` });
    assert.equal(receipt.artifactState, 'READY');
    assert.match(receipt.reference, /^PPS-MBL-20261201-/);

    const again = await w.service.submit(token, proof, body);
    assert.deepEqual(again, receipt, 'a replay returns the same receipt');
    assert.equal(w.state.intakeCalls.length, 1, 'no second KOSIPA request');
    assert.deepEqual(await w.service.validate(token), { state: 'CONSUMED', canVerifyReceipt: true, savingsType: 'SIMPANAN WAJIB' });
    const pdf = Buffer.from(await w.service.pdf(token, proof));
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.equal(Buffer.from(await w.service.operatorPdf(receipt.reference)).subarray(0, 5).toString(), '%PDF-');

    w.state.statuses.set(receipt.reference, 'APPROVED');
    const apps = await w.service.listApplications(undefined, { q: receipt.reference });
    assert.equal(apps.applications[0].status, 'APPROVED');
    assert.equal(apps.applications[0].amount, '200000');
    const links = await w.service.listLinks(undefined, { q: String(w.memberId) });
    assert.equal(links.links[0].state, 'CONSUMED');
  } finally { await w.service.close(); }
});

test('OTP falls back to email when WhatsApp fails; a link to a member with an open request is refused', { skip: !enabled }, async () => {
  const w = world();
  try {
    const issued = await w.service.issueLink(String(w.memberId), { actorRef: 'console:7', branch: '1' }, 'COPY');
    assert.equal(issued.delivery.status, 'NOT_SENT');
    w.state.waFail = true;
    advance(61_000);
    const challenge = await w.service.requestChallenge(tokenOf(issued.url));
    assert.equal(challenge.channel, 'EMAIL');
    assert.equal(w.state.emails.at(-1).kind, 'OTP');
    w.state.open = 1;
    await assert.rejects(w.service.issueLink(String(w.memberId), { actorRef: 'console:7', branch: '1' }, 'COPY'), { code: 'PENDING_CONFLICT' });
  } finally { await w.service.close(); }
});

test('an interrupted KOSIPA intake is completed by a retry (same link, same document)', { skip: !enabled }, async () => {
  const w = world();
  try {
    const token = tokenOf((await w.service.issueLink(String(w.memberId), { actorRef: 'console:7', branch: '1' }, 'WHATSAPP')).url);
    advance(61_000);
    const proof = await verified(w, token);
    const body = await submission(w, token, proof, '175000');
    w.state.intakeFailNext = true;
    await assert.rejects(w.service.submit(token, proof, body), { code: 'BUSY_RETRY' });
    // The legacy row may already exist (open=1): the retry must not be refused as a conflict.
    const receipt = await w.service.submit(token, proof, await submission(w, token, proof, '175000'));
    assert.equal(w.state.intakeCalls.length, 2);
    assert.equal(w.state.intakeCalls[0].clientKey, w.state.intakeCalls[1].clientKey, 'same idempotency key');
    assert.match(receipt.reference, /^PPS-MBL-/);
  } finally { await w.service.close(); }
});

test('reissue revokes the previous link; revoke and contact change close a link; locked after 5 wrong codes', { skip: !enabled }, async () => {
  const w = world();
  try {
    const actor = { actorRef: 'console:7', branch: '1' };
    const first = await w.service.issueLink(String(w.memberId), actor, 'COPY');
    const second = await w.service.issueLink(String(w.memberId), actor, 'COPY');
    assert.deepEqual(await w.service.validate(tokenOf(first.url)), { state: 'REVOKED', savingsType: 'SIMPANAN WAJIB' });
    const token = tokenOf(second.url);
    advance(61_000);
    const challenge = await w.service.requestChallenge(token);
    for (let i = 0; i < 5; i++) await assert.rejects(w.service.verifyChallenge(token, challenge.challengeRef, '999999' === w.state.wa.at(-1).code ? '888888' : '999999'), { code: 'OTP_INVALID' });
    await assert.rejects(w.service.verifyChallenge(token, challenge.challengeRef, w.state.wa.at(-1).code), { code: 'CHALLENGE_LOCKED' });
    const third = await w.service.issueLink(String(w.memberId), actor, 'COPY');
    w.state.members.get(w.memberId).phone = '0813 0000 1111';
    assert.deepEqual(await w.service.validate(tokenOf(third.url)), { state: 'REVOKED', savingsType: 'SIMPANAN WAJIB' }, 'changed contact closes the link');
    const fourth = await w.service.issueLink(String(w.memberId), actor, 'COPY');
    await w.service.revokeLink(fourth.linkRef, 'salah kirim', actor);
    assert.equal((await w.service.validate(tokenOf(fourth.url))).state, 'REVOKED');
    advance(49 * 3_600_000);
    const fifth = await w.service.issueLink(String(w.memberId), actor, 'COPY');
    advance(48 * 3_600_000 + 1);
    assert.deepEqual(await w.service.validate(tokenOf(fifth.url)), { state: 'EXPIRED', savingsType: 'SIMPANAN WAJIB' });
  } finally { await w.service.close(); }
});

test('the feature account cannot delete or change the schema', { skip: !enabled }, async () => {
  const mysql = (await import('mysql2/promise')).default;
  const c = await mysql.createConnection({ uri: process.env.PSS_PROD_TEST_URL });
  try {
    await assert.rejects(c.query('DELETE FROM pss_audit WHERE 1=0'), /DELETE command denied/);
    await assert.rejects(c.query('ALTER TABLE pss_audit ADD COLUMN x INT'), /ALTER command denied/);
  } finally { await c.end(); }
});

test('without a WhatsApp OTP template: link by WhatsApp, OTP by email; members without email are refused', { skip: !enabled }, async () => {
  const w = world({ whatsappOtp: false });
  try {
    const actor = { actorRef: 'console:7', branch: '1' };
    const issued = await w.service.issueLink(String(w.memberId), actor, 'WHATSAPP');
    assert.equal(issued.delivery.status, 'SENT'); assert.equal(w.state.wa.at(-1).kind, 'LINK');
    const token = tokenOf(issued.url);
    assert.deepEqual((await w.service.validate(token)).contact, { channel: 'EMAIL', destination: 'bu***@example.co.id' });
    advance(61_000);
    const challenge = await w.service.requestChallenge(token);
    assert.equal(challenge.channel, 'EMAIL');
    assert.equal(w.state.wa.filter((m) => m.kind === 'OTP').length, 0, 'no WhatsApp OTP attempt');
    const { proof } = await w.service.verifyChallenge(token, challenge.challengeRef, w.state.emails.at(-1).code);
    assert.equal((await w.service.validate(token, proof)).state, 'READY');
    w.state.members.get(w.memberId).email = null;
    await assert.rejects(w.service.issueLink(String(w.memberId), actor, 'WHATSAPP'), { code: 'CONTACT_MISSING' });
  } finally { await w.service.close(); }
});
