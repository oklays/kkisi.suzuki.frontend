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

function world({ whatsappOtp = true, otpChannel } = {}) {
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
  const waConfig = { otpTemplate: whatsappOtp ? 'kkisi_otp' : null };
  const service = createProductionSecureLinkService({
    config: { databaseUrl: process.env.PSS_PROD_TEST_URL, production: false, publicOrigin: 'https://smart.kkisitb2.id', hashKey: '11'.repeat(32), encryptionKeyHex: '22'.repeat(32), whatsapp: waConfig, otpChannel, smtp: null },
    legacy, intake, whatsapp, email, clock: () => clock,
  });
  return { memberId, state, service, waConfig };
}
const tokenOf = (url) => new URL(url, 'https://x').searchParams.get('k');
async function signature() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="white"/><path d="M20 80 C 80 10, 140 110, 200 40 S 280 90, 300 30" stroke="black" stroke-width="6" fill="none"/></svg>';
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}
async function verified(w, token) {
  const challenge = await w.service.requestChallenge(token);
  const code = w.state.wa.at(-1).code;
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
    assert.equal(issued.expiresAt, clock + 7 * 86_400_000);
    assert.match(w.state.wa[0].expiresLabel, /8 Desember 2026.*10[.:]00 WIB/);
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
    assert.deepEqual(w.state.emails.map(m => m.kind), ['SUBMISSION_CONFIRMATION']);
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
    assert.deepEqual(await Promise.all([[receipt.reference, 200000], [receipt.reference, 250000], ['PPS-MBL-20261201-NONE', 200000]].map((a) => w.service.hasEvidence(...a))), [true, false, false],
      'console approval needs the sealed evidence of this request for the same amount');

    w.state.statuses.set(receipt.reference, 'APPROVED');
    const apps = await w.service.listApplications(undefined, { q: receipt.reference });
    assert.equal(apps.applications[0].status, 'APPROVED');
    assert.equal(apps.applications[0].amount, '200000');
    const links = await w.service.listLinks(undefined, { q: String(w.memberId) });
    assert.equal(links.links[0].state, 'CONSUMED');
    advance(issued.expiresAt - clock);
    assert.equal((await w.service.validate(token)).state, 'EXPIRED', 'do not offer receipt verification after expiry');
    await assert.rejects(w.service.receipt(token, proof), { code: 'LINK_EXPIRED' });
    assert.equal((await w.service.listLinks(undefined, { q: issued.linkRef })).links[0].state, 'CONSUMED');
  } finally { await w.service.close(); }
});

test('failed WhatsApp OTP is invalidated without sending email, retry stays on WhatsApp', { skip: !enabled }, async () => {
  const w = world();
  try {
    const issued = await w.service.issueLink(String(w.memberId), { actorRef: 'console:7', branch: '1' }, 'COPY');
    assert.equal(issued.delivery.status, 'NOT_SENT');
    w.state.waFail = true;
    advance(61_000);
    const token = tokenOf(issued.url);
    await assert.rejects(w.service.requestChallenge(token), { code: 'DELIVERY_UNAVAILABLE' });
    assert.deepEqual(w.state.emails, []);
    const mysql = (await import('mysql2/promise')).default;
    const db = await mysql.createConnection({ uri: process.env.PSS_PROD_TEST_URL });
    try {
      const [[row]] = await db.execute('SELECT state,code_hash,channel FROM pss_challenge WHERE link_id=?', [issued.linkRef]);
      assert.deepEqual(row, { state: 2, code_hash: null, channel: 'WHATSAPP' });
    } finally { await db.end(); }
    w.state.waFail = false;
    advance(61_000);
    assert.equal((await w.service.requestChallenge(token)).channel, 'WHATSAPP');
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
  } finally { await w.service.close(); }
});

test('broadcast link works past 48 h and expires exactly at day seven even with fresh proof', { skip: !enabled }, async () => {
  const { secureLinkIssuer } = await import('../src/infrastructure/console/secure-link-blast.ts');
  const w = world();
  try {
    const issuer = secureLinkIssuer(w.service, 'https://smart.kkisitb2.id', { actorRef: 'console:7', branch: '1' });
    const issued = await issuer.issue(w.memberId);
    const token = tokenOf(issued.url);
    const list = async () => (await w.service.listLinks(undefined, { q: issued.linkRef })).links[0];
    assert.equal(issued.expiresAt, clock + 7 * 86_400_000);
    assert.equal((await list()).expiresAt, issued.expiresAt);
    advance(7 * 86_400_000 - 1);
    assert.equal((await list()).state, 'ACTIVE');
    const proof = await verified(w, token);
    assert.equal((await w.service.validate(token, proof)).state, 'READY');
    const body = await submission(w, token, proof);
    advance(1);
    assert.equal((await list()).state, 'EXPIRED');
    assert.equal((await w.service.validate(token, proof)).state, 'EXPIRED');
    await assert.rejects(w.service.requestChallenge(token), { code: 'LINK_EXPIRED' });
    await assert.rejects(w.service.submit(token, proof, body), { code: 'LINK_EXPIRED' });
    assert.equal(w.state.intakeCalls.length, 0);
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

test('a missing WhatsApp OTP template blocks issuance even with SMTP and a valid email', { skip: !enabled }, async () => {
  const w = world({ whatsappOtp: false });
  try {
    for (const channel of ['COPY', 'WHATSAPP', 'EMAIL']) {
      await assert.rejects(w.service.issueLink(String(w.memberId), undefined, channel), { code: 'DELIVERY_UNCONFIGURED' });
    }
    assert.deepEqual(w.state.wa, []);
    assert.deepEqual(w.state.emails, []);
  } finally { await w.service.close(); }
});

test('email alone cannot authorize a secure link', { skip: !enabled }, async () => {
  const w = world();
  try {
    for (const phone of [null, '021 1234567']) {
      w.state.members.get(w.memberId).phone = phone;
      await assert.rejects(w.service.issueLink(String(w.memberId), undefined, 'COPY'), { code: 'CONTACT_PHONE_MISSING' });
    }
    assert.deepEqual(w.state.emails, []);
  } finally { await w.service.close(); }
});

test('personal broadcast without email sends and resends only to the bound WhatsApp number', { skip: !enabled }, async () => {
  const w = world();
  try {
    const { secureLinkIssuer } = await import('../src/infrastructure/console/secure-link-blast.ts');
    const issuer = secureLinkIssuer(w.service, 'https://smart.kkisitb2.id', { actorRef: 'console:7', branch: 'KKISI' });
    const member = w.state.members.get(w.memberId);
    member.email = null;
    const token = tokenOf((await issuer.issue(w.memberId)).url);
    const contact = { channel: 'WHATSAPP', destination: '+62 812-****-7890' };
    assert.deepEqual((await w.service.validate(token)).contact, contact);
    assert.deepEqual(w.state.wa, [], 'opening the link alone does not request an OTP');
    const first = await w.service.requestChallenge(token);
    await assert.rejects(w.service.requestChallenge(token), { code: 'RESEND_TOO_SOON' });
    advance(61_000);
    const second = await w.service.requestChallenge(token);
    for (const [index, challenge] of [first, second].entries()) {
      assert.deepEqual(challenge, { ...contact, challengeRef: challenge.challengeRef, retryAfterSeconds: 60 });
      assert.equal(w.state.wa[index].kind, 'OTP');
      assert.equal(w.state.wa[index].to, '6281234567890');
      assert.match(w.state.wa[index].code, /^\d{6}$/);
    }
    await assert.rejects(w.service.verifyChallenge(token, first.challengeRef, w.state.wa[0].code), { code: 'CHALLENGE_SUPERSEDED' });
    const { proof } = await w.service.verifyChallenge(token, second.challengeRef, w.state.wa[1].code);
    assert.equal((await w.service.validate(token, proof)).state, 'READY');
    member.phone = '0813 0000 1111';
    advance(61_000);
    await assert.rejects(w.service.requestChallenge(token), { code: 'LINK_REVOKED' });
    assert.equal(w.state.wa.length, 2);
    assert.deepEqual(w.state.emails, []);
  } finally { await w.service.close(); }
});

test('a previously issued link cannot send OTP by email when the WhatsApp template is removed', { skip: !enabled }, async () => {
  const w = world();
  try {
    const issued = await w.service.issueLink(String(w.memberId), undefined, 'EMAIL');
    assert.equal(issued.expiresAt, clock + 7 * 86_400_000);
    assert.equal(w.state.emails[0].expiresAt, issued.expiresAt);
    assert.equal(issued.delivery.status, 'SENT');
    const token = tokenOf(issued.url);
    assert.equal((await w.service.validate(token)).contact.channel, 'WHATSAPP');
    w.waConfig.otpTemplate = null;
    assert.equal((await w.service.validate(token)).contact, null);
    await assert.rejects(w.service.requestChallenge(token), { code: 'DELIVERY_UNAVAILABLE' });
    assert.deepEqual(w.state.emails.map(m => m.kind), ['LINK']);
    assert.deepEqual(w.state.wa, []);
  } finally { await w.service.close(); }
});

test('PSS_OTP_CHANNEL=EMAIL sends the code by email only, even without a WhatsApp OTP template', { skip: !enabled }, async () => {
  const w = world({ whatsappOtp: false, otpChannel: 'EMAIL' });
  try {
    const issued = await w.service.issueLink(String(w.memberId), undefined, 'COPY');
    const token = tokenOf(issued.url);
    assert.equal((await w.service.validate(token)).contact.channel, 'EMAIL');
    const challenge = await w.service.requestChallenge(token);
    assert.equal(challenge.channel, 'EMAIL');
    assert.deepEqual(w.state.wa, []);
    const otp = w.state.emails.find((m) => m.kind === 'OTP');
    assert.ok(otp && /^\d{6}$/.test(otp.code));
    assert.ok((await w.service.verifyChallenge(token, challenge.challengeRef, otp.code)).proof);
  } finally { await w.service.close(); }
});

test('PSS_OTP_CHANNEL=EMAIL refuses a member without a valid email and never falls back to WhatsApp', { skip: !enabled }, async () => {
  const w = world({ otpChannel: 'EMAIL' });
  try {
    w.state.members.get(w.memberId).email = null;
    await assert.rejects(w.service.issueLink(String(w.memberId), undefined, 'COPY'), { code: 'CONTACT_MISSING' });
    assert.deepEqual(w.state.wa, []);
  } finally { await w.service.close(); }
});

test('PSS_OTP_CHANNEL=EMAIL: a failed email send invalidates the code and does not use WhatsApp', { skip: !enabled }, async () => {
  const w = world({ otpChannel: 'EMAIL' });
  try {
    const issued = await w.service.issueLink(String(w.memberId), undefined, 'COPY');
    const token = tokenOf(issued.url);
    const original = w.state.emails.push.bind(w.state.emails);
    w.state.emails.push = () => { throw new Error('SMTP_DOWN'); };
    await assert.rejects(w.service.requestChallenge(token), { code: 'DELIVERY_UNAVAILABLE' });
    w.state.emails.push = original;
    assert.deepEqual(w.state.wa, []);
  } finally { await w.service.close(); }
});
