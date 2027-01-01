import { KosipaError } from '@koperasi/domain/kosipa';
import {
  MEMBER_REQUEST, intakeLedgerKey, isMemberRequestType, isPublicSavingsReference, isRequestDecisionAction, parseMemberIntake, parseRequestDecision, parseRequestDocNo,
  type DeductionIntake, type LoanIntake, type MemberRequestType, type RequestDecision, type RequestDecisionAction,
} from '@koperasi/domain/kosipa/member-request';
import { calculateLoanReview, type LoanReviewInput, type LoanReviewPolicy, type LoanReviewSimulation } from '@koperasi/domain/kosipa/loan-application-review';
import type { CapabilitySet } from '@koperasi/domain/console/capabilities';
import {
  hasWriteCapability, runKosipaCommand, runMemberIntakeCommand,
  type CommandActor, type CommandEnvelope, type CommandOutcome, type CommandPorts, type CommandSpec, type MemberChannelPorts,
} from './pipeline.ts';
import type { LegacyFenceState } from './master.ts';

/**
 * Member requests (P1; rules in @koperasi/domain/kosipa/member-request).
 *   intake  (member channel, signed internal request)  feature `member.intake`     loan / deduction request OPEN
 *   reject  loan request       (kosipa.request.decide)  feature `request.loan`      fenced against legacy loan status writers
 *   approve / reject deduction (kosipa.request.decide, or the role-derived kosipa.deduction.decide)  feature `request.deduction` fenced against
 *                              mobile/pengajuan_mobile_c, or owner-approved coexistence (deductionShared)
 */
export const MEMBER_INTAKE_FEATURE = 'member.intake';
export const REQUEST_FEATURE: Record<MemberRequestType, string> = { loan: 'request.loan', deduction: 'request.deduction' };

export type IntakeResult = { docNo: string; status: string; type: MemberRequestType; summary: Record<string, string | number> };
export type RequestDecisionResult = { docNo: string; status: string; version: string };

export const MEMBER_REQUEST_CHANNELS = ['pwa', 'public-link', 'smartkkisi'] as const;
const STATUSES = ['OPEN', 'APPROVED', 'REJECTED', 'POSTING', 'ALL'] as const;
export const MEMBER_REQUEST_PAGE_SIZES = [10, 20, 50, 100] as const;
export type MemberRequestChannel = (typeof MEMBER_REQUEST_CHANNELS)[number];
export type MemberRequestPreview = {
  type: MemberRequestType; id: number; docNo: string; docDate: string | null; status: string | null; channel: MemberRequestChannel;
  member: { nik: string; name: string; section: string | null };
  detail: { product?: string | null; amount?: string | null; months?: number | null; purpose?: string | null; savingsType?: string | null; previous?: string | null; requested?: string | null; effective?: string | null };
};
export type MemberRequestRow = MemberRequestPreview & {
  detail: MemberRequestPreview['detail'] & {
    rejection?: string | null; converted?: boolean; disbursementStatus?: string | null; disbursedAt?: string | null;
    location?: string | null; createdAt?: string | null; updatedAt?: string | null; postedAt?: string | null;
  };
  version: string;
};
export type MemberRequestFilter = {
  type: MemberRequestType; status: (typeof STATUSES)[number]; month: string; applicationType?: string; channel?: MemberRequestChannel;
  search?: string; page: number; pageSize: (typeof MEMBER_REQUEST_PAGE_SIZES)[number];
};
export type MemberRequestPage = {
  rows: MemberRequestPreview[];
  summary: { total: number; open: number; approved: number; rejected: number };
  pagination: { page: number; pageSize: number; total: number; pageCount: number };
  options: { applicationTypes: string[]; channels: MemberRequestChannel[] };
};
export type MemberRequestKey = { id: number } | { docNo: string };

export interface MemberRequestRepository {
  /** ONE transaction: lock the member row, ledger replay, re-check member + rules on locked data, insert OPEN request, verify, ledger row. */
  intakeLoan(envelope: CommandEnvelope, input: LoanIntake): Promise<CommandOutcome<IntakeResult>>;
  intakeDeduction(envelope: CommandEnvelope, input: DeductionIntake): Promise<CommandOutcome<IntakeResult>>;
  /** ONE transaction: (fence) lock request (+ member + active deduction rows), version check, plan, guarded UPDATE/INSERT, verify, ledger row. */
  decide(envelope: CommandEnvelope, type: MemberRequestType, docNo: string, action: RequestDecisionAction, decision: RequestDecision): Promise<CommandOutcome<RequestDecisionResult>>;
  list(filter: MemberRequestFilter): Promise<MemberRequestPage>;
  detail(type: MemberRequestType, key: MemberRequestKey): Promise<{ row: MemberRequestRow; canDecide: boolean; canApprove: boolean } | null>;
  loanReview(id: number, canReadPayroll: boolean): Promise<LoanReviewRecord | null>;
  fenceState(type: MemberRequestType): Promise<LegacyFenceState>;
  /** Owner-approved legacy coexistence, deduction decisions only. Loan request rejection always requires the fence. */
  readonly deductionShared?: boolean;
}

// ----------------------------------------------------------------------------------------------------------------- intake
export type MemberIntakePorts = MemberChannelPorts & { requests: MemberRequestRepository };

/** Body = the strict intake shape (parseMemberIntake). The member identity in it is re-verified by the repository under lock. */
export function submitMemberIntake(ports: MemberIntakePorts, requestId: string, body: unknown): Promise<CommandOutcome<IntakeResult>> {
  return runMemberIntakeCommand(ports, requestId, {
    command: 'member.request.submit',
    feature: MEMBER_INTAKE_FEATURE,
    parse(raw) {
      const input = parseMemberIntake(raw);
      const { clientKey, ...payload } = input;
      return { input, idempotencyKey: intakeLedgerKey(input.member.memberId, clientKey), subject: { type: `request.${input.kind}`, ref: `member:${input.member.memberId}` }, payload };
    },
    // The ledger names the concrete command; the request hash (spec command + subject + payload) already binds the type.
    execute: (envelope, input) => (input.kind === 'loan'
      ? ports.requests.intakeLoan({ ...envelope, command: 'member.request.loan.submit' }, input)
      : ports.requests.intakeDeduction({ ...envelope, command: 'member.request.deduction.submit' }, input)),
  }, body);
}

// ------------------------------------------------------------------------------------------------------------- decisions
export type MemberRequestPorts = CommandPorts & { requests: MemberRequestRepository };

export async function decideMemberRequest(ports: MemberRequestPorts, actor: CommandActor & Pick<Reader, 'canSwitchBranch'>, rawType: string, rawDocNo: string, rawAction: string, body: unknown): Promise<CommandOutcome<RequestDecisionResult>> {
  if (!isMemberRequestType(rawType) || !isRequestDecisionAction(rawAction)) throw new KosipaError('NOT_FOUND');
  const type = rawType, action = rawAction;
  assertRequestAccess(actor, type);
  if (type === 'loan' && action === 'approve') throw new KosipaError('REQUEST_TYPE_UNSUPPORTED');   // conversion into a loan is legacy F47
  const spec: CommandSpec<{ docNo: string; decision: RequestDecision }, RequestDecisionResult> = {
    command: `request.${type}.${action}`, feature: REQUEST_FEATURE[type], capability: decisionCapability(actor, type), audit: action === 'approve' ? 'kosipa.request.approve' : 'kosipa.request.reject',
    parse(raw) {
      const docNo = parseRequestDocNo(rawDocNo);
      const decision = parseRequestDecision(raw, action);
      return { input: { docNo, decision }, subject: { type: `request.${type}`, ref: docNo }, payload: decision };
    },
    execute: (envelope, i) => ports.requests.decide(envelope, type, i.docNo, action, i.decision),
  };
  return runKosipaCommand(ports, actor, spec, body, `request.${type}:route`);
}

type Reader = { capabilities: CapabilitySet; kosipaUserId: number | null; userId: number; canSwitchBranch: boolean };
type ReadPorts = Pick<MemberRequestPorts, 'requests' | 'ownership' | 'now'>;
const VIEW: Record<MemberRequestType, 'kosipa.loan.view' | 'kosipa.savings.view'> = { loan: 'kosipa.loan.view', deduction: 'kosipa.savings.view' };
const MONTH = /^[1-9]\d{3}-(0[1-9]|1[0-2])$/;
/** `linkRequired`: the user may decide, but has no linked KOSIPA account to sign the decision with. */
type DecisionAvailability = { legacy: LegacyFenceState; shared: boolean; owned: boolean; writable: boolean; linkRequired: boolean; canDecide: boolean };
type RowActions = { canApprove: boolean; canReject: boolean };
export type MemberRequestList = Omit<MemberRequestPage, 'rows'> & DecisionAvailability & {
  filter: MemberRequestFilter; rows: (MemberRequestPreview & RowActions)[];
};
export type MemberRequestDetail = DecisionAvailability & { row: MemberRequestRow & RowActions };

// The POS home branch has no verified mapping to a KOSIPA loan or savings request.
// The existing cooperative administrator roles can switch branch, and must also have the KOSIPA view capabilities.
// Exception: a role allowed to decide deductions (kosipa.deduction.decide) also reads the deduction requests it decides.
function assertRequestAccess(actor: Pick<Reader, 'capabilities' | 'canSwitchBranch'>, type: MemberRequestType) {
  if (!(actor.canSwitchBranch || (type === 'deduction' && actor.capabilities.has('kosipa.deduction.decide'))) || !actor.capabilities.has(VIEW[type]) || !actor.capabilities.has('kosipa.member.view')) throw new KosipaError('FORBIDDEN');
}

/** A personal grant is recorded first; otherwise deductions fall back to the role-derived capability. */
const decisionCapability = (actor: Pick<Reader, 'capabilities'>, type: MemberRequestType): 'kosipa.request.decide' | 'kosipa.deduction.decide' =>
  type === 'deduction' && !actor.capabilities.has('kosipa.request.decide') ? 'kosipa.deduction.decide' : 'kosipa.request.decide';

async function decisionAvailability(ports: ReadPorts, actor: Reader, type: MemberRequestType): Promise<DecisionAvailability> {
  const legacy = await ports.requests.fenceState(type);
  const owned = ports.ownership.owns(REQUEST_FEATURE[type]);
  const shared = type === 'deduction' && ports.requests.deductionShared === true;
  const writable = owned && (shared || legacy === 'fenced');
  const capability = decisionCapability(actor, type);
  return { legacy, shared, owned, writable, linkRequired: actor.kosipaUserId === null && actor.capabilities.has(capability), canDecide: writable && hasWriteCapability(actor, capability) };
}

const maskedNik = (raw: string) => {
  const nik = raw.trim();
  return nik ? `••••${nik.length > 2 ? nik.slice(-2) : ''}` : '';
};

function safePositiveInt(raw: string | number | undefined): number | undefined {
  if (!/^\d{1,15}$/.test(String(raw ?? ''))) return undefined;
  const n = Number(raw);
  return n > 0 && Number.isSafeInteger(n) ? n : undefined;
}

export async function listMemberRequests(ports: ReadPorts, actor: Reader, raw: {
  type?: string; status?: string; month?: string; applicationType?: string; channel?: string; search?: string; page?: string | number; pageSize?: string | number;
}): Promise<MemberRequestList> {
  const type: MemberRequestType = isMemberRequestType(raw.type) ? raw.type : 'loan';
  assertRequestAccess(actor, type);
  const status = STATUSES.find((s) => s === raw.status) ?? 'OPEN';
  const jkt = new Date(ports.now().getTime() + 7 * 3_600_000).toISOString().slice(0, 7);
  const month = raw.month && MONTH.test(raw.month) ? raw.month : jkt;
  const pageSize = MEMBER_REQUEST_PAGE_SIZES.find((size) => size === safePositiveInt(raw.pageSize)) ?? 20;
  const search = raw.search?.trim();
  const filter = {
    type, status, month, page: safePositiveInt(raw.page) ?? 1, pageSize,
    applicationType: raw.applicationType?.trim().slice(0, 50) || undefined,
    channel: MEMBER_REQUEST_CHANNELS.find((value) => value === raw.channel),
    search: search && /^[A-Za-z0-9./-]{1,50}$/.test(search) ? search : undefined,
  };
  const [page, availability] = await Promise.all([ports.requests.list(filter), decisionAvailability(ports, actor, type)]);
  return {
    ...page, ...availability, filter: { ...filter, page: page.pagination.page },
    rows: page.rows.map(({ type, id, docNo, docDate, status, channel, member, detail }) => {
      const eligible = availability.canDecide && status === MEMBER_REQUEST.open && !isPublicSavingsReference(docNo);
      return { type, id, docNo, docDate, status, channel, member: { ...member, nik: maskedNik(member.nik) }, detail,
        canApprove: eligible && type === 'deduction', canReject: eligible };
    }),
  };
}

export async function readMemberRequest(ports: ReadPorts, actor: Reader, rawType: string | undefined, rawKey: { id?: string; docNo?: string }): Promise<MemberRequestDetail> {
  if (!isMemberRequestType(rawType)) throw new KosipaError('NOT_FOUND');
  assertRequestAccess(actor, rawType);
  if ((rawKey.id === undefined) === (rawKey.docNo === undefined)) throw new KosipaError('INVALID_INPUT');
  let key: MemberRequestKey;
  if (rawKey.docNo !== undefined) key = { docNo: parseRequestDocNo(rawKey.docNo) };
  else {
    const id = safePositiveInt(rawKey.id);
    if (id === undefined || id > 2_147_483_647) throw new KosipaError('INVALID_INPUT');
    key = { id };
  }
  const [detail, availability] = await Promise.all([ports.requests.detail(rawType, key), decisionAvailability(ports, actor, rawType)]);
  if (!detail) throw new KosipaError('NOT_FOUND');
  const { row } = detail;
  return { ...availability, row: { ...row, member: { ...row.member, nik: maskedNik(row.member.nik) },
    canReject: availability.canDecide && detail.canDecide, canApprove: availability.canDecide && detail.canApprove } };
}

export type ActiveLoanObligation = {
  docNo: string; product: string | null; amount: string | null; installment: string | null; outstanding: string | null; remaining: number | null;
};
export type LoanReviewRecord = {
  row: MemberRequestRow; canReject: boolean; writerConfigured: boolean;
  policy: LoanReviewPolicy | null; funding: string | null; disbursement: string | null; dueDay: number | null;
  originalSalary: string | null; salary: string | null; memberState: 'active' | 'inactive' | 'unverified';
  activeLoans: ActiveLoanObligation[] | null; existingMonthly: string | null;
  rejectionBy: string | null; attachments: string[];
  resultingLoan: { docNo: string; status: string | null; amount: string | null; months: number | null; installment: string | null;
    method: string | null; rate: string | null; admin: string | null; insurance: string | null; rollover: string | null; disbursement: string | null } | null;
};
export type LoanApplicationReview = Omit<LoanReviewRecord, 'writerConfigured' | 'canReject'> & {
  legacy: LegacyFenceState; canOpenLegacy: boolean; canReject: boolean; canReadPayroll: boolean; canEdit: boolean; initial: LoanReviewInput; simulation: LoanReviewSimulation;
};

function loanReviewId(raw: string) {
  const id = safePositiveInt(raw);
  if (id === undefined || id > 2_147_483_647) throw new KosipaError('NOT_FOUND');
  return id;
}

export async function readLoanApplicationReview(ports: ReadPorts, actor: Reader, rawId: string): Promise<LoanApplicationReview> {
  assertRequestAccess(actor, 'loan');
  const id = loanReviewId(rawId);
  const canReadPayroll = actor.capabilities.has('kosipa.payroll.view');
  const [record, availability] = await Promise.all([ports.requests.loanReview(id, canReadPayroll), decisionAvailability(ports, actor, 'loan')]);
  if (!record) throw new KosipaError('NOT_FOUND');
  const { writerConfigured, canReject, ...detail } = record;
  const row = { ...record.row, member: { ...record.row.member,
    nik: actor.capabilities.has('kosipa.member.pii') ? record.row.member.nik : maskedNik(record.row.member.nik) } };
  const initial = { amount: row.detail.amount ?? '', months: row.detail.months ?? 0 };
  const canEdit = row.status === MEMBER_REQUEST.open && !row.detail.converted && Boolean(record.policy?.editable) && hasWriteCapability(actor, 'kosipa.request.decide');
  return { ...detail, row, initial, canReadPayroll, canEdit, legacy: availability.legacy,
    canOpenLegacy: canReject && availability.legacy === 'legacy-active',
    canReject: canReject && writerConfigured && availability.canDecide,
    simulation: calculateLoanReview(record.policy, initial, canReadPayroll && !row.detail.converted ? { salary: record.salary, existing: record.existingMonthly } : null, row.status === MEMBER_REQUEST.open) };
}

export async function simulateLoanApplicationReview(ports: Pick<ReadPorts, 'requests'>, actor: Reader, rawId: string, body: unknown): Promise<LoanReviewSimulation> {
  assertRequestAccess(actor, 'loan');
  const id = loanReviewId(rawId);
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new KosipaError('INVALID_INPUT');
  const input = body as Partial<LoanReviewInput>;
  if (Object.keys(input).some(key => key !== 'amount' && key !== 'months') || typeof input.amount !== 'string' || input.amount.length > 18 || typeof input.months !== 'number') {
    throw new KosipaError('INVALID_INPUT');
  }
  const canReadPayroll = actor.capabilities.has('kosipa.payroll.view');
  const record = await ports.requests.loanReview(id, canReadPayroll);
  if (!record) throw new KosipaError('NOT_FOUND');
  const { row, policy } = record;
  const changed = input.amount !== row.detail.amount || input.months !== row.detail.months;
  if (changed && (!hasWriteCapability(actor, 'kosipa.request.decide') || row.status !== MEMBER_REQUEST.open || row.detail.converted || !policy?.editable)) throw new KosipaError('FORBIDDEN');
  return calculateLoanReview(policy, { amount: input.amount, months: input.months }, canReadPayroll && !row.detail.converted ? { salary: record.salary, existing: record.existingMonthly } : null, row.status === MEMBER_REQUEST.open);
}
