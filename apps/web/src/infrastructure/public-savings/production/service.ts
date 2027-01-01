import { createHash, randomBytes, randomInt } from 'node:crypto';
import mysql, { type Pool, type PoolConnection, type RowDataPacket } from 'mysql2/promise';
import { policyForSavingsType, type PublicSavingsType } from '@koperasi/domain/kosipa/savings-policy';
import { evaluateOtpAttempt, evaluateOtpResend, evaluateVerificationProof } from '@koperasi/domain/kosipa/savings-link';
import { buildSubmissionSnapshot, type SubmissionSnapshot } from '@koperasi/domain/kosipa/savings-snapshot';
import { createPublicSavingsArtifactStore, WAJIB_PDF_TEMPLATE, type ArtifactBlobStore } from '../artifacts.ts';
import { keyedDigest, openEvidence, sealEvidence, secretMatches } from '../security.ts';
import type { PublicSavingsDeliveryProvider } from '../providers.ts';
import { PublicSavingsServiceError, type ListQuery, type OperatorScope, type SubmissionInput } from '../service.ts';
import { whatsappOtpConfigured, type ProductionConfig } from './config.ts';
import type { LegacyMember, LegacyPort } from './legacy.ts';
import { maskMobile, normalizeIndonesianMobile, type TemplateMessage } from './whatsapp.ts';

/**
 * Production secure link (spec public-simpanan-sukarela/22): feature state lives in its own database (pss_* tables), legacy facts are
 * read through the existing reader, and the request row is written by the live member-intake command (remarks SECURE_LINK), so KOSIPA
 * approves it on its existing mobile-request screen. Scope: Simpanan Wajib increase only.
 *
 * Consistency across the two databases: before the intake runs, the link is marked doc_no='PENDING'; the intake is idempotent on the
 * link-derived client key, so a retry after any interruption replays the same legacy document and then completes the evidence.
 */
export const SAVINGS_TYPE: PublicSavingsType = 'SIMPANAN WAJIB';
const FORM_VERSION = 'KKISI-PSW-FORM-v1', CONSENT_VERSION = 'KKISI-PSW-CONSENT-v1';
export const CONSENT_TEXT = 'Saya mengajukan perubahan potongan Simpanan Wajib sesuai nominal dan periode yang saya tinjau. Saya menyetujui penyimpanan bukti persetujuan dan tanda tangan untuk pengajuan ini. Perubahan berlaku pada siklus payroll pertama yang memenuhi syarat setelah persetujuan koperasi, tanpa berlaku surut. Pengajuan ini belum merupakan persetujuan atau bukti pemotongan payroll.';
const LINK_STATES = ['ACTIVE', 'EXPIRED', 'CONSUMED', 'REVOKED'], APPLICATION_STATES = ['OPEN', 'APPROVED', 'REJECTED'];

export type Channel = 'WHATSAPP' | 'EMAIL';
export type IssueChannel = Channel | 'COPY';
export interface IntakePort { submit(input: { memberId: number; nik: string; savingsType: string; requestedRp: number; clientKey: string }): Promise<{ docNo: string }> }
export interface WhatsAppPort {
  send(message: TemplateMessage): Promise<string>;
  /** Accepted messages are only queued by the gateway, not yet handed to WhatsApp. */
  readonly queues?: boolean;
  /** Optional check that this member may be messaged, before a link is issued (so a refused member keeps the earlier link). */
  prepare?(to: string, memberName: string): Promise<void>;
}
export interface ProductionDeps {
  config: ProductionConfig; legacy: LegacyPort; intake: IntakePort;
  whatsapp: WhatsAppPort | null; email: PublicSavingsDeliveryProvider | null;
  clock?: () => number; pool?: Pool; intakeEnabled?: () => boolean;
}

type Row = RowDataPacket & Record<string, unknown>;
const deny = (code: string): never => { throw new PublicSavingsServiceError(code); };
const hex = () => randomBytes(16).toString('hex');
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const maskNik = (nik: string) => '••••' + nik.slice(-4);
const isWajib = (type: string) => /\bwajib\b/i.test(type);
const validEmail = (value: string | null) => !!value && value.length <= 254 && /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,63}$/.test(value);
const maskEmail = (value: string) => { const [user, domain] = value.split('@'); return `${user.slice(0, 2)}***@${domain}`; };
const wholeRupiah = (decimal: string): string | null => (/^(0|[1-9]\d*)(?:\.0+)?$/.test(decimal) ? decimal.split('.')[0] : null);
const jakartaLabel = (ms: number) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(ms)) + ' WIB';

interface Eligible { member: LegacyMember; legacyType: string; originalRp: string; phone: string | null; email: string | null }
interface Review { memberRef: string; nik: string; name: string; section: string; savingsType: PublicSavingsType; original: string; period: { year: number; month: number }; formVersion: string; consentVersion: string; policyVersion: string; contactHash: string }
interface Envelope { contractVersion: 'pss-evidence/v1'; snapshot: SubmissionSnapshot; member: { name: string; maskedIdentifier: string; departmentName: string }; consentText: string; verifiedAtEpochMs: number; templateVersion: string; rendererVersion: string }

export function createProductionSecureLinkService(deps: ProductionDeps) {
  const { config, legacy } = deps;
  const now = deps.clock ?? Date.now;
  const policy = policyForSavingsType(SAVINGS_TYPE)!;
  const rules = policy.rules;
  const pool = deps.pool ?? mysql.createPool({ uri: config.databaseUrl.replace(/[?&]connection_limit=\d+/, ''), connectionLimit: 2, queueLimit: 32, connectTimeout: 5000,
    supportBigNumbers: true, bigNumberStrings: true, multipleStatements: false, timezone: 'Z' });
  const accepted = deps.whatsapp?.queues ? 'QUEUED' as const : 'SENT' as const;
  const digest = (purpose: string, value: string) => keyedDigest(config.hashKey, purpose, value);
  const blobs: ArtifactBlobStore = {
    async put(ref, sealed) { await pool.execute('INSERT INTO pss_blob(ref,sealed,created_ms) VALUES(?,?,?)', [ref, Buffer.from(sealed), now()]); },
    async get(ref) { const [rows] = await pool.execute<Row[]>('SELECT sealed FROM pss_blob WHERE ref=?', [ref]); return rows.length === 1 ? (rows[0].sealed as Buffer) : null; },
  };
  const artifacts = createPublicSavingsArtifactStore({ directory: '/nonexistent-pss-artifacts', encryptionKeyHex: config.encryptionKeyHex, blobs });

  async function tx<T>(work: (c: PoolConnection) => Promise<T>): Promise<T> {
    const c = await pool.getConnection();
    try {
      await c.query('SET SESSION innodb_lock_wait_timeout=5'); await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'); await c.beginTransaction();
      const value = await work(c); await c.commit(); return value;
    } catch (error) { await c.rollback().catch(() => undefined); throw error; } finally { c.release(); }
  }
  const audit = (c: PoolConnection | Pool, linkId: string | null, memberId: number | null, event: string, actor: string | null = null, detail: string | null = null) =>
    c.execute('INSERT INTO pss_audit(link_id,member_id,event,actor_ref,detail,created_ms) VALUES(?,?,?,?,?,?)', [linkId, memberId, event, actor, detail?.slice(0, 200) ?? null, now()]);
  const recordDelivery = (linkId: string, kind: string, channel: Channel, status: 'SENT' | 'QUEUED' | 'FAILED', ref: string | null, error: string | null) =>
    pool.execute('INSERT INTO pss_delivery(link_id,kind,channel,status,provider_ref,error,created_ms) VALUES(?,?,?,?,?,?,?)', [linkId, kind, channel, status, ref, error?.slice(0, 64) ?? null, now()]).catch(() => undefined);

  // ------------------------------------------------------------------------------------------------ eligibility and review
  const contactHash = (m: LegacyMember) => digest('contact', JSON.stringify([m.id, m.nik, normalizeIndonesianMobile(m.phone), (m.email ?? '').toLowerCase()]));
  const activeMember = (member: LegacyMember) => (member.status ?? '').toUpperCase() === rules.eligibility.requiredMembershipStatus && !member.exited;
  async function activeWajibDeduction(member: LegacyMember) {
    const wajib = (await legacy.deductions(member.nik)).filter((d) => d.status === 1 && isWajib(d.type));
    return wajib.length === 1 ? wajib[0] : null;
  }
  async function eligible(memberId: number, opts: { ignoreOpen?: boolean } = {}): Promise<Eligible> {
    const member = await legacy.member(memberId);
    if (!member) return deny('MEMBER_UNAVAILABLE');
    if (!activeMember(member)) deny('MEMBER_INACTIVE');
    const deduction = await activeWajibDeduction(member) ?? deny('ASSISTED_REQUIRED');
    const originalRp = wholeRupiah(deduction.amount ?? '0') ?? deny('ASSISTED_REQUIRED');
    if (!opts.ignoreOpen && await legacy.openRequests(member.nik, [deduction.type, SAVINGS_TYPE]) > 0) deny('PENDING_CONFLICT');
    return { member, legacyType: deduction.type, originalRp, phone: normalizeIndonesianMobile(member.phone), email: validEmail(member.email) ? member.email : null };
  }
  function nextPeriod(): { year: number; month: number } {
    const jakarta = new Date(now() + 7 * 3_600_000);
    const month = jakarta.getUTCMonth() + 2;
    return month > 12 ? { year: jakarta.getUTCFullYear() + 1, month: 1 } : { year: jakarta.getUTCFullYear(), month };
  }
  function amountRules(originalRp: string) {
    const inc = BigInt(rules.monetary.increment), max = BigInt(rules.monetary.maxAmount === 'NO_ADDITIONAL_BUSINESS_CAP' ? rules.monetary.technicalMaxAmount : rules.monetary.maxAmount);
    const min = [BigInt(rules.monetary.minAmount), (BigInt(originalRp) / inc + BigInt(1)) * inc].reduce((a, b) => (a > b ? a : b));
    if (min > max) deny('ASSISTED_REQUIRED');
    return { min, max, inc };
  }
  function reviewOf(e: Eligible): Review {
    return { memberRef: String(e.member.id), nik: e.member.nik, name: e.member.name, section: e.member.section ?? '-', savingsType: SAVINGS_TYPE, original: e.originalRp,
      period: nextPeriod(), formVersion: FORM_VERSION, consentVersion: CONSENT_VERSION, policyVersion: policy.policyVersion, contactHash: contactHash(e.member) };
  }

  // ------------------------------------------------------------------------------------------------ links
  async function link(c: PoolConnection | Pool, token: string, lock = false): Promise<Row> {
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) deny('LINK_INVALID');
    const [rows] = await c.execute<Row[]>('SELECT * FROM pss_link WHERE token_hash=?' + (lock ? ' FOR UPDATE' : ''), [digest('token', token)]);
    return rows.length === 1 ? rows[0] : deny('LINK_INVALID');
  }
  function usable(l: Row, member: LegacyMember, allowConsumed = false) {
    if (l.state === 'REVOKED') deny('LINK_REVOKED');
    if (Number(l.expires_ms) <= now()) deny('LINK_EXPIRED');
    if (l.contact_hash !== contactHash(member)) deny('LINK_REVOKED');
    if (l.state !== 'ACTIVE' && !(allowConsumed && l.state === 'CONSUMED')) deny('LINK_CONSUMED');
  }
  /** A link must have a usable OTP destination even when the link itself is copied or emailed. */
  function contactOf(e: Pick<Eligible, 'phone' | 'email'>): { channel: Channel; destination: string } | null {
    // PSS_OTP_CHANNEL picks one channel for the code; there is no silent fallback to the other one.
    if (config.otpChannel === 'EMAIL') return e.email && deps.email ? { channel: 'EMAIL', destination: maskEmail(e.email) } : null;
    if (e.phone && deps.whatsapp && whatsappOtpConfigured(config)) return { channel: 'WHATSAPP', destination: maskMobile(e.phone) };
    return null;
  }

  async function issueLink(memberRef: string, operator: OperatorScope | undefined, channel: IssueChannel = 'WHATSAPP') {
    if (deps.intakeEnabled?.() === false) deny('ACTIVATION_BLOCKED');
    if (!/^[1-9]\d{0,9}$/.test(memberRef) || !['WHATSAPP', 'EMAIL', 'COPY'].includes(channel)) deny('INVALID_INPUT');
    const e = await eligible(Number(memberRef));
    if (channel === 'WHATSAPP' && (!e.phone || !deps.whatsapp)) deny(e.phone ? 'DELIVERY_UNCONFIGURED' : 'CONTACT_PHONE_MISSING');
    if (channel === 'EMAIL' && (!e.email || !deps.email)) deny(e.email ? 'DELIVERY_UNCONFIGURED' : 'CONTACT_EMAIL_MISSING');
    if (!contactOf(e)) deny(config.otpChannel === 'EMAIL' ? (e.email ? 'DELIVERY_UNCONFIGURED' : 'CONTACT_MISSING') : e.phone ? 'DELIVERY_UNCONFIGURED' : 'CONTACT_PHONE_MISSING');
    // Whatever carries the link, a member who cannot be messaged could never receive the OTP.
    if (deps.whatsapp?.prepare && (channel === 'WHATSAPP' || config.otpChannel !== 'EMAIL')) {
      try { await deps.whatsapp.prepare(e.phone!, e.member.name); }
      catch (error) {
        const code = (error as Error).message;
        deny(code === 'OWA_CONSENT_REQUIRED' ? 'CONTACT_NOT_OPTED_IN' : code === 'OWA_RECIPIENT_SUPPRESSED' ? 'CONTACT_OPTED_OUT' : 'DELIVERY_UNAVAILABLE');
      }
    }
    const token = randomBytes(32).toString('base64url'), id = hex(), created = now(), expires = created + rules.token.ttlHours * 3_600_000;
    const actor = operator?.actorRef ?? 'unknown';
    await tx(async (c) => {
      await c.execute("UPDATE pss_link SET state='REVOKED',revoked_ms=?,revoked_by=?,revoke_reason='REPLACED' WHERE member_id=? AND state='ACTIVE'", [created, actor, e.member.id]);
      await c.execute(`INSERT INTO pss_link(id,member_id,savings_type,member_name,member_masked,token_hash,contact_hash,state,expires_ms,created_ms,created_by)
        VALUES(?,?,?,?,?,?,?,'ACTIVE',?,?,?)`, [id, e.member.id, SAVINGS_TYPE, e.member.name.slice(0, 80), maskNik(e.member.nik), digest('token', token), contactHash(e.member), expires, created, actor]);
      await audit(c, id, e.member.id, 'LINK_ISSUED', actor, channel);
    });
    const url = `${config.publicOrigin}/simpanan-sukarela?k=${token}`;
    let delivery: { channel: IssueChannel; status: 'SENT' | 'QUEUED' | 'FAILED' | 'NOT_SENT'; destination?: string } = { channel, status: 'NOT_SENT' };
    if (channel === 'WHATSAPP') {
      try { const ref = await deps.whatsapp!.send({ kind: 'LINK', to: e.phone!, memberName: e.member.name, expiresLabel: jakartaLabel(expires), expiresAt: expires, token, url }); await recordDelivery(id, 'LINK', 'WHATSAPP', accepted, ref, null); delivery = { channel, status: accepted, destination: maskMobile(e.phone!) }; }
      catch (error) { await recordDelivery(id, 'LINK', 'WHATSAPP', 'FAILED', null, (error as Error).message); delivery = { channel, status: 'FAILED', destination: maskMobile(e.phone!) }; }
    } else if (channel === 'EMAIL') {
      try { await deps.email!.deliver({ id: 'link-' + id, kind: 'LINK', destination: e.email!, url, expiresAt: expires, memberName: e.member.name.slice(0, 60) }); await recordDelivery(id, 'LINK', 'EMAIL', 'SENT', null, null); delivery = { channel, status: 'SENT', destination: maskEmail(e.email!) }; }
      catch (error) { await recordDelivery(id, 'LINK', 'EMAIL', 'FAILED', null, (error as Error).message); delivery = { channel, status: 'FAILED', destination: maskEmail(e.email!) }; }
    }
    // The URL is returned to the operator so the link can still be shared manually when sending failed.
    return { linkRef: id, url: `/simpanan-sukarela?k=${token}`, expiresAt: expires, savingsType: SAVINGS_TYPE, delivery };
  }

  async function revokeLink(linkRef: string, reason: string, operator?: OperatorScope) {
    if (!/^[0-9a-f]{32}$/.test(linkRef) || typeof reason !== 'string' || !reason.trim() || reason.length > 200) deny('INVALID_INPUT');
    await tx(async (c) => {
      const [rows] = await c.execute<Row[]>('SELECT id,member_id,state FROM pss_link WHERE id=? FOR UPDATE', [linkRef]);
      if (rows.length !== 1) deny('LINK_INVALID');
      if (rows[0].state !== 'ACTIVE') deny('LINK_CONSUMED');
      await c.execute("UPDATE pss_link SET state='REVOKED',revoked_ms=?,revoked_by=?,revoke_reason=? WHERE id=? AND state='ACTIVE'", [now(), operator?.actorRef ?? 'unknown', reason.trim(), linkRef]);
      await audit(c, linkRef, Number(rows[0].member_id), 'LINK_REVOKED', operator?.actorRef ?? null, reason.trim());
    });
  }

  // ------------------------------------------------------------------------------------------------ member flow
  async function proofRow(l: Row, member: LegacyMember, value?: string): Promise<Row> {
    if (!value || !/^[A-Za-z0-9_-]{43}$/.test(value)) return deny('VERIFICATION_REQUIRED');
    const [rows] = await pool.execute<Row[]>('SELECT * FROM pss_proof WHERE link_id=? AND proof_hash=?', [l.id, digest('proof', value)]);
    if (rows.length !== 1) return deny('VERIFICATION_REQUIRED');
    const checked = evaluateVerificationProof({ memberRef: String(member.id), linkRef: String(l.id), contactVersion: String(rows[0].contact_hash), verifiedAtEpochMs: Number(rows[0].created_ms) },
      { memberRef: String(l.member_id), linkRef: String(l.id), contactVersion: contactHash(member), linkExpiresAtEpochMs: Number(l.expires_ms) }, now(), policy);
    if (!checked.ok) deny(checked.error.code);
    return rows[0];
  }

  async function validate(token: string, proofValue?: string) {
    const l = await link(pool, token);
    if (l.state === 'REVOKED') return { state: 'REVOKED', savingsType: SAVINGS_TYPE };
    if (Number(l.expires_ms) <= now()) return { state: 'EXPIRED', savingsType: SAVINGS_TYPE };
    const member = await legacy.member(Number(l.member_id));
    if (!member || l.contact_hash !== contactHash(member)) return { state: 'REVOKED', savingsType: SAVINGS_TYPE };
    if (l.state === 'CONSUMED') return { state: 'CONSUMED', canVerifyReceipt: true, savingsType: SAVINGS_TYPE };
    if (!proofValue) {
      const contact = contactOf({ phone: normalizeIndonesianMobile(member.phone), email: validEmail(member.email) ? member.email : null });
      const verification = { state: 'VERIFICATION_REQUIRED', savingsType: SAVINGS_TYPE, contact };
      if (l.state !== 'ACTIVE' || !contact || !activeMember(member)) return verification;
      const deduction = await activeWajibDeduction(member);
      const currentDeduction = deduction?.amount == null ? null : wholeRupiah(deduction.amount);
      if (currentDeduction === null) return verification;
      const current = await link(pool, token);
      if (current.contact_hash !== l.contact_hash || current.state === 'REVOKED') return { state: 'REVOKED', savingsType: SAVINGS_TYPE };
      if (Number(current.expires_ms) <= now()) return { state: 'EXPIRED', savingsType: SAVINGS_TYPE };
      if (current.state === 'CONSUMED') return { state: 'CONSUMED', canVerifyReceipt: true, savingsType: SAVINGS_TYPE };
      return current.state === 'ACTIVE' ? { ...verification, currentDeduction } : verification;
    }
    await proofRow(l, member, proofValue);
    const e = await eligible(member.id, { ignoreOpen: l.doc_no === 'PENDING' });
    const review = reviewOf(e), limits = amountRules(e.originalRp);
    return { state: 'READY', savingsType: SAVINGS_TYPE, form: {
      memberName: review.name, maskedIdentifier: maskNik(review.nik), sectionId: review.section, sectionName: review.section, savingsType: SAVINGS_TYPE,
      originalDeduction: review.original, requestedPeriod: review.period, consentVersion: CONSENT_VERSION, consentText: CONSENT_TEXT, formVersion: FORM_VERSION,
      reviewFingerprint: sha(JSON.stringify(review)), policy: { minAmount: String(limits.min), increment: String(limits.inc), maxAmount: String(limits.max) },
    } };
  }

  async function requestChallenge(token: string) {
    const prepared = await tx(async (c) => {
      const l = await link(c, token, true);
      const member = await legacy.member(Number(l.member_id)) ?? deny('MEMBER_UNAVAILABLE');
      usable(l, member, true);
      if (Number(l.failed_attempts) >= rules.otp.maxFailedAttempts) deny('CHALLENGE_LOCKED');
      const phone = normalizeIndonesianMobile(member.phone), email = validEmail(member.email) ? member.email : null;
      const contact = contactOf({ phone, email }) ?? deny('DELIVERY_UNAVAILABLE');
      const [history] = await c.execute<Row[]>('SELECT link_id,created_ms FROM pss_challenge WHERE member_id=? AND created_ms>?', [member.id, now() - 3_600_000]);
      const resend = evaluateOtpResend({ linkSendTimesEpochMs: history.filter((h) => h.link_id === l.id).map((h) => Number(h.created_ms)), memberSendTimesEpochMs: history.map((h) => Number(h.created_ms)) }, now(), policy);
      if (!resend.ok) deny(resend.error.code);
      await c.execute('UPDATE pss_challenge SET state=2,code_hash=NULL WHERE link_id=? AND state=0', [l.id]);
      const ref = hex(), code = randomInt(0, 1_000_000).toString().padStart(6, '0'), created = now(), expires = created + rules.otp.ttlMinutes * 60_000;
      await c.execute('INSERT INTO pss_challenge(id,link_id,member_id,code_hash,channel,state,created_ms,expires_ms) VALUES(?,?,?,?,?,0,?,?)', [ref, l.id, member.id, digest('otp:' + ref, code), contact.channel, created, expires]);
      await audit(c, String(l.id), member.id, 'OTP_REQUESTED', null, contact.channel);
      return { linkId: String(l.id), ref, code, expires, name: member.name, phone, email, contact };
    });
    let sent: Channel | null = null;
    if (prepared.contact.channel === 'WHATSAPP') {
      try { const id = await deps.whatsapp!.send({ kind: 'OTP', to: prepared.phone!, memberName: prepared.name, code: prepared.code, expiresAt: prepared.expires, challengeRef: prepared.ref }); await recordDelivery(prepared.linkId, 'OTP', 'WHATSAPP', accepted, id, null); sent = 'WHATSAPP'; }
      catch (error) { await recordDelivery(prepared.linkId, 'OTP', 'WHATSAPP', 'FAILED', null, (error as Error).message); }
    }
    if (prepared.contact.channel === 'EMAIL') {
      try { await deps.email!.deliver({ id: 'otp-' + prepared.ref, kind: 'OTP', destination: prepared.email!, code: prepared.code, expiresAt: prepared.expires }); await recordDelivery(prepared.linkId, 'OTP', 'EMAIL', 'SENT', null, null); sent = 'EMAIL'; }
      catch (error) { await recordDelivery(prepared.linkId, 'OTP', 'EMAIL', 'FAILED', null, (error as Error).message); }
    }
    // A failed send invalidates the code; the other channel is never used as a fallback.
    if (!sent) { await pool.execute('UPDATE pss_challenge SET state=2,code_hash=NULL WHERE id=?', [prepared.ref]); deny('DELIVERY_UNAVAILABLE'); }
    return { challengeRef: prepared.ref, retryAfterSeconds: rules.otp.resendMinIntervalSeconds, ...prepared.contact };
  }

  async function verifyChallenge(token: string, challengeRef: string, code: string) {
    if (!/^[0-9a-f]{32}$/.test(challengeRef) || !/^\d{6}$/.test(code)) deny('INVALID_INPUT');
    const outcome = await tx(async (c) => {
      const l = await link(c, token, true);
      const member = await legacy.member(Number(l.member_id)) ?? deny('MEMBER_UNAVAILABLE');
      usable(l, member, true);
      const [rows] = await c.execute<Row[]>('SELECT * FROM pss_challenge WHERE id=? AND link_id=? FOR UPDATE', [challengeRef, l.id]);
      if (rows.length !== 1) deny('CHALLENGE_INVALID');
      const ch = rows[0];
      const allowed = evaluateOtpAttempt({ issuedAtEpochMs: Number(ch.created_ms), failedAttempts: Number(l.failed_attempts), usedAtEpochMs: Number(ch.state) === 1 ? Number(ch.created_ms) : null, superseded: Number(ch.state) === 2 }, now(), policy);
      if (!allowed.ok) deny(allowed.error.code);
      if (!secretMatches(String(ch.code_hash), digest('otp:' + challengeRef, code))) {
        await c.execute('UPDATE pss_link SET failed_attempts=failed_attempts+1 WHERE id=?', [l.id]);
        await audit(c, String(l.id), member.id, 'OTP_REJECTED');
        return { error: 'OTP_INVALID' as const };
      }
      await c.execute('UPDATE pss_challenge SET state=1,code_hash=NULL WHERE id=?', [challengeRef]);
      const proof = randomBytes(32).toString('base64url'), created = now();
      await c.execute('INSERT INTO pss_proof(id,link_id,proof_hash,contact_hash,created_ms,expires_ms) VALUES(?,?,?,?,?,?)',
        [hex(), l.id, digest('proof', proof), contactHash(member), created, Math.min(created + rules.otp.proofTtlMinutes * 60_000, Number(l.expires_ms))]);
      await audit(c, String(l.id), member.id, 'OTP_VERIFIED', null, String(ch.channel));
      return { proof };
    });
    if ('error' in outcome) deny(outcome.error!);
    return { proof: (outcome as { proof: string }).proof };
  }

  async function finalReceipt(l: Row) {
    const [rows] = await pool.execute<Row[]>('SELECT doc_no,savings_type,pdf_ref FROM pss_application WHERE link_id=?', [l.id]);
    if (rows.length !== 1) deny('SUBMISSION_NOT_FOUND');
    return { reference: String(rows[0].doc_no), savingsType: String(rows[0].savings_type), artifactState: rows[0].pdf_ref ? 'READY' : 'PENDING', pdfAvailable: !!rows[0].pdf_ref };
  }

  async function submit(token: string, proofValue: string, input: SubmissionInput) {
    if (deps.intakeEnabled?.() === false) deny('ACTIVATION_BLOCKED');
    if (!input || input.consent !== true || !/^[1-9]\d{0,15}$/.test(input.amountRupiah ?? '') || !/^[A-Za-z0-9_-]{16,128}$/.test(input.idempotencyKey ?? '')) deny('INVALID_INPUT');
    const l = await link(pool, token);
    const member = await legacy.member(Number(l.member_id)) ?? deny('MEMBER_UNAVAILABLE');
    usable(l, member, true);
    const proof = await proofRow(l, member, proofValue);
    if (l.state === 'CONSUMED') return finalReceipt(l);           // replay after a completed submission
    const e = await eligible(member.id, { ignoreOpen: l.doc_no === 'PENDING' });
    const review = reviewOf(e);
    if (!secretMatches(sha(JSON.stringify(review)), input.reviewFingerprint ?? '') || input.formVersion !== FORM_VERSION || input.consentVersion !== CONSENT_VERSION
      || input.sectionId !== review.section || Number(input.startMonth) !== review.period.month || Number(input.startYear) !== review.period.year) deny('FORM_CHANGED');
    const limits = amountRules(e.originalRp), amount = BigInt(input.amountRupiah);
    if (amount < limits.min || amount > limits.max || amount % limits.inc !== BigInt(0)) deny('AMOUNT_OUT_OF_RANGE');

    let signature: SubmissionSnapshot['signature'];
    try { signature = await artifacts.stageSignature(input.signature); } catch { return deny('SIGNATURE_INVALID'); }
    const built = buildSubmissionSnapshot({ memberRef: String(member.id), sectionId: review.section, savingsType: SAVINGS_TYPE, originalDeduction: review.original,
      requestedAmount: input.amountRupiah, requestedPeriod: review.period, effectivePeriodCondition: 'FIRST_ELIGIBLE_PAYROLL_CYCLE_AFTER_APPROVAL',
      consentTextVersion: CONSENT_VERSION, formVersion: FORM_VERSION, consent: true, submittedAtEpochMs: now(),
      verification: { proofRef: String(proof.id), contactVersion: review.contactHash, method: `${String((await lastChannel(String(l.id))) ?? 'WHATSAPP')}_CHANNEL_POSSESSION` }, signature }, policy);
    if (!built.ok) return deny(built.error.code);

    // Mark the link before writing to KOSIPA: a retry then skips the open-request check and replays the same legacy document.
    await tx(async (c) => {
      const locked = await link(c, token, true); usable(locked, member);
      if (locked.doc_no === null) await c.execute("UPDATE pss_link SET doc_no='PENDING' WHERE id=? AND doc_no IS NULL", [l.id]);
    });
    let docNo: string;
    try { ({ docNo } = await deps.intake.submit({ memberId: member.id, nik: member.nik, savingsType: e.legacyType, requestedRp: Number(amount), clientKey: `pss-${l.id}` })); }
    catch (error) { const code = (error as { code?: unknown }).code; return deny(typeof code === 'string' ? code : 'DEPENDENCY_UNAVAILABLE'); }

    const envelope: Envelope = { contractVersion: 'pss-evidence/v1', snapshot: built.value, member: { name: review.name, maskedIdentifier: maskNik(review.nik), departmentName: review.section },
      consentText: CONSENT_TEXT, verifiedAtEpochMs: Number(proof.created_ms), templateVersion: WAJIB_PDF_TEMPLATE.templateVersion, rendererVersion: WAJIB_PDF_TEMPLATE.rendererVersion };
    let pdfRef: string | null = null;
    try { pdfRef = (await artifacts.renderSubmissionPdf({ reference: docNo, snapshot: envelope.snapshot, member: envelope.member, consentText: envelope.consentText, templateVersion: envelope.templateVersion, verifiedAtEpochMs: envelope.verifiedAtEpochMs })).storageRef; }
    catch { pdfRef = null; }    // the evidence is still sealed; the PDF can be rendered later
    await tx(async (c) => {
      const locked = await link(c, token, true);
      if (locked.state === 'CONSUMED') return;
      await c.execute(`INSERT INTO pss_application(doc_no,link_id,member_id,savings_type,member_name,member_masked,original_rp,requested_rp,envelope_cipher,envelope_hash,pdf_ref,created_ms)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`, [docNo, l.id, member.id, SAVINGS_TYPE, review.name.slice(0, 80), maskNik(review.nik), Number(review.original), Number(amount),
        sealEvidence(envelope, config.encryptionKeyHex, docNo), sha(JSON.stringify(envelope)), pdfRef, now()]);
      await c.execute("UPDATE pss_link SET state='CONSUMED',consumed_ms=?,doc_no=? WHERE id=?", [now(), docNo, l.id]);
      await audit(c, String(l.id), member.id, 'SUBMISSION_COMMITTED', null, docNo);
    });
    if (e.email && deps.email) {
      deps.email.deliver({ id: 'confirm-' + l.id, kind: 'SUBMISSION_CONFIRMATION', destination: e.email, reference: docNo })
        .then(() => recordDelivery(String(l.id), 'CONFIRMATION', 'EMAIL', 'SENT', null, null), (error) => recordDelivery(String(l.id), 'CONFIRMATION', 'EMAIL', 'FAILED', null, (error as Error).message));
    }
    return finalReceipt(l);
  }
  async function lastChannel(linkId: string): Promise<string | null> {
    const [rows] = await pool.execute<Row[]>('SELECT channel FROM pss_challenge WHERE link_id=? AND state=1 ORDER BY created_ms DESC LIMIT 1', [linkId]);
    return rows.length ? String(rows[0].channel) : null;
  }

  async function receipt(token: string, proofValue: string) {
    const l = await link(pool, token);
    const member = await legacy.member(Number(l.member_id)) ?? deny('MEMBER_UNAVAILABLE');
    usable(l, member, true); await proofRow(l, member, proofValue);
    if (l.state !== 'CONSUMED') deny('SUBMISSION_NOT_FOUND');
    return finalReceipt(l);
  }
  async function pdfBytes(row: Row): Promise<Uint8Array> {
    const envelope = openEvidence<Envelope>(String(row.envelope_cipher), config.encryptionKeyHex, String(row.doc_no));
    if (!secretMatches(sha(JSON.stringify(envelope)), String(row.envelope_hash))) deny('SNAPSHOT_INTEGRITY_INVALID');
    let ref = row.pdf_ref ? String(row.pdf_ref) : null;
    if (!ref) {
      ref = (await artifacts.renderSubmissionPdf({ reference: String(row.doc_no), snapshot: envelope.snapshot, member: envelope.member, consentText: envelope.consentText, templateVersion: envelope.templateVersion, verifiedAtEpochMs: envelope.verifiedAtEpochMs })).storageRef;
      await pool.execute('UPDATE pss_application SET pdf_ref=? WHERE doc_no=? AND pdf_ref IS NULL', [ref, row.doc_no]);
    }
    return artifacts.readPrivateArtifact(ref);
  }
  async function pdf(token: string, proofValue: string) {
    const l = await link(pool, token);
    const member = await legacy.member(Number(l.member_id)) ?? deny('MEMBER_UNAVAILABLE');
    usable(l, member, true); await proofRow(l, member, proofValue);
    const [rows] = await pool.execute<Row[]>('SELECT * FROM pss_application WHERE link_id=?', [l.id]);
    return rows.length === 1 ? pdfBytes(rows[0]) : deny('PDF_NOT_READY');
  }

  // ------------------------------------------------------------------------------------------------ console
  async function listMembers(query: string) {
    if (typeof query !== 'string' || query.trim().length < 2 || query.length > 50) deny('INVALID_INPUT');
    const found = await legacy.search(query);
    return { members: found.map((m) => ({ memberRef: String(m.id), name: m.name, maskedIdentifier: maskNik(m.nik), sectionName: m.section ?? '-',
      contact: { whatsapp: !!normalizeIndonesianMobile(m.phone), email: validEmail(m.email) } })) };
  }
  function listWindow(query: ListQuery, states: readonly string[]) {
    const q = typeof query.q === 'string' ? query.q.trim() : '';
    if (q.length > 50 || (query.status && !states.includes(query.status))) deny('INVALID_INPUT');
    const pageSize = Math.min(50, Math.max(5, Math.trunc(Number(query.pageSize) || 10))), page = Math.min(10_000, Math.max(1, Math.trunc(Number(query.page) || 1)));
    return { q, like: '%' + q.replace(/[\\%_]/g, (m) => '\\' + m) + '%', status: query.status || '', page, pageSize, offset: (page - 1) * pageSize };
  }
  async function listLinks(_operator?: OperatorScope, query: ListQuery = {}) {
    const w = listWindow(query, LINK_STATES), t = now();
    const derived = `CASE WHEN state='ACTIVE' AND expires_ms<=${t} THEN 'EXPIRED' ELSE state END`;
    const search = w.q ? { sql: ' AND (member_name LIKE ? OR id LIKE ? OR CAST(member_id AS CHAR)=? OR doc_no=?)', params: [w.like, w.like, w.q, w.q] } : { sql: '', params: [] as string[] };
    const filter = w.status ? ` AND ${derived}=?` : '', params = [...search.params, ...(w.status ? [w.status] : [])];
    const [counts] = await pool.execute<Row[]>(`SELECT ${derived} s,COUNT(*) n FROM pss_link WHERE 1=1${search.sql} GROUP BY 1`, search.params);
    const [total] = await pool.execute<Row[]>(`SELECT COUNT(*) n FROM pss_link WHERE 1=1${search.sql}${filter}`, params);
    const [rows] = await pool.execute<Row[]>(`SELECT id,member_id,savings_type,member_name,member_masked,${derived} s,expires_ms,created_ms FROM pss_link WHERE 1=1${search.sql}${filter} ORDER BY created_ms DESC LIMIT ${w.pageSize} OFFSET ${w.offset}`, params);
    return { links: rows.map((r) => ({ linkRef: String(r.id), memberRef: String(r.member_id), memberName: String(r.member_name), maskedIdentifier: String(r.member_masked), savingsType: String(r.savings_type), state: String(r.s), expiresAt: Number(r.expires_ms), createdAt: Number(r.created_ms) })),
      total: Number(total[0].n), page: w.page, pageSize: w.pageSize, counts: Object.fromEntries(LINK_STATES.map((k) => [k, Number(counts.find((c) => c.s === k)?.n ?? 0)])) };
  }
  async function listApplications(_operator?: OperatorScope, query: ListQuery = {}) {
    const w = listWindow(query, APPLICATION_STATES);
    const search = w.q ? { sql: ' AND (member_name LIKE ? OR doc_no LIKE ?)', params: [w.like, w.like] } : { sql: '', params: [] as string[] };
    // Status lives in KOSIPA (legacy); the feature database only knows the submission. Bounded: newest 500 matching rows.
    const [rows] = await pool.execute<Row[]>(`SELECT doc_no,savings_type,member_name,member_masked,original_rp,requested_rp,envelope_cipher,pdf_ref,created_ms FROM pss_application WHERE 1=1${search.sql} ORDER BY created_ms DESC LIMIT 500`, search.params);
    const statuses = await legacy.requestStatuses(rows.map((r) => String(r.doc_no)));
    const all = rows.map((r) => {
      let period: { year: number; month: number } | string = '-';
      try { period = openEvidence<Envelope>(String(r.envelope_cipher), config.encryptionKeyHex, String(r.doc_no)).snapshot.requestedPeriod; } catch { period = '-'; }
      return { reference: String(r.doc_no), savingsType: String(r.savings_type), name: String(r.member_name), maskedIdentifier: String(r.member_masked), amount: String(r.requested_rp),
        originalAmount: r.original_rp === null ? null : String(r.original_rp), requestedPeriod: period, status: statuses.get(String(r.doc_no)) ?? 'OPEN', artifactState: r.pdf_ref ? 'READY' : 'PENDING', createdAt: Number(r.created_ms) };
    });
    const counts = Object.fromEntries(APPLICATION_STATES.map((k) => [k, all.filter((a) => a.status === k).length]));
    const filtered = w.status ? all.filter((a) => a.status === w.status) : all;
    return { applications: filtered.slice(w.offset, w.offset + w.pageSize), total: filtered.length, page: w.page, pageSize: w.pageSize, counts };
  }
  /** The submission behind this KOSIPA request is sealed here (signature, consent, verified contact) for the same amount. */
  async function hasEvidence(reference: string, requestedRp: number): Promise<boolean> {
    const [rows] = await pool.execute<Row[]>('SELECT requested_rp FROM pss_application WHERE doc_no=?', [reference]);
    return rows.length === 1 && Number(rows[0].requested_rp) === requestedRp;
  }
  async function operatorPdf(reference: string) {
    if (!/^[A-Za-z0-9-]{6,40}$/.test(reference)) deny('SUBMISSION_NOT_FOUND');
    const [rows] = await pool.execute<Row[]>('SELECT * FROM pss_application WHERE doc_no=?', [reference]);
    return rows.length === 1 ? pdfBytes(rows[0]) : deny('SUBMISSION_NOT_FOUND');
  }

  /** Delivery of a link sent by another channel adapter (the console WhatsApp blast issues with COPY, then sends it itself). */
  async function recordLinkDelivery(linkRef: string, status: 'SENT' | 'QUEUED' | 'FAILED', providerRef: string | null, error: string | null) {
    if (!/^[0-9a-f]{32}$/.test(linkRef)) deny('INVALID_INPUT');
    await recordDelivery(linkRef, 'LINK', 'WHATSAPP', status, providerRef?.slice(0, 128) ?? null, error);
  }

  return { issueLink, revokeLink, recordLinkDelivery, validate, requestChallenge, verifyChallenge, submit, receipt, pdf, listMembers, listLinks, listApplications, operatorPdf, hasEvidence, close: () => pool.end() };
}
export type ProductionSecureLinkService = ReturnType<typeof createProductionSecureLinkService>;
