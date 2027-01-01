'use client';

import { ArrowRight, Check, CircleCheck, CircleX, Clock3, EllipsisVertical, Eye, Info, Send, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import type { MemberRequestDetail } from '@koperasi/application/kosipa/commands/member-request';
import { StatusBadge } from './KosipaUI';
import { MemberRequestActions } from './MemberRequestActions';
import { REQUEST_CHANNEL_LABELS, requestAmount, requestDifference, requestMonth, requestStamp, requestStatus } from './member-request-display';

type Detail = MemberRequestDetail;
type DetailState = { status: 'loading' | 'error' } | { status: 'ready'; detail: Detail };

export function MemberRequestDetailTrigger({ id, reference, csrfToken, canApprove, canReject }: {
  id: number; reference: string; csrfToken: string; canApprove: boolean; canReject: boolean;
}) {
  const titleId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const lastTrigger = useRef<HTMLButtonElement | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [initial, setInitial] = useState<'view' | 'approve' | 'reject'>('view');
  const [state, setState] = useState<DetailState>({ status: 'loading' });
  const [open, setOpen] = useState(false);
  const type = 'deduction';

  useEffect(() => () => pending.current?.abort(), []);

  async function loadDetail() {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setState({ status: 'loading' });
    try {
      const response = await fetch('/api/kosipa/member-requests?' + new URLSearchParams({ type, id: String(id) }), {
        signal: request.signal, cache: 'no-store',
      });
      if (!response.ok) throw new Error('Member request unavailable');
      const detail: Detail = await response.json();
      if (detail.row?.id !== id || detail.row.type !== type || !detail.row.version) throw new Error('Unexpected member request');
      if (!request.signal.aborted) setState({ status: 'ready', detail });
    } catch {
      if (!request.signal.aborted) setState({ status: 'error' });
    }
  }

  function view(action: 'view' | 'approve' | 'reject' = 'view', from?: HTMLButtonElement) {
    if (menu.current?.matches(':popover-open')) menu.current.hidePopover();
    lastTrigger.current = from ?? trigger.current;
    setInitial(action);
    setOpen(true);
    dialog.current?.showModal();
    void loadDetail();
  }

  function showMenu(event: MouseEvent<HTMLButtonElement>) {
    const element = menu.current;
    if (!element) return;
    if (element.matches(':popover-open')) {
      element.hidePopover();
      return;
    }
    lastTrigger.current = event.currentTarget;
    const rect = event.currentTarget.getBoundingClientRect();
    element.style.left = `${Math.max(8, Math.min(rect.right - 194, innerWidth - 202))}px`;
    element.style.top = `${rect.bottom + 108 <= innerHeight ? rect.bottom + 4 : Math.max(8, rect.top - 108)}px`;
    element.showPopover();
  }

  function closed() {
    pending.current?.abort();
    setOpen(false);
    lastTrigger.current?.focus();
  }

  return <>
    <button ref={trigger} className="requests-icon-button" type="button" aria-label={`Lihat detail ${reference || 'pengajuan'}`} aria-haspopup="dialog" onClick={event => view('view', event.currentTarget)}><Eye size={17} aria-hidden="true" /></button>
    {(canApprove || canReject) && <>
      <button className="requests-icon-button requests-more" type="button" aria-label={`Aksi ${reference || 'pengajuan'}`} aria-haspopup="dialog" onClick={showMenu}><EllipsisVertical size={18} aria-hidden="true" /></button>
      <div ref={menu} popover="auto" className="requests-action-popover" role="group" aria-label="Tindakan pengajuan">
        {canApprove && <button type="button" onClick={() => view('approve', lastTrigger.current ?? undefined)}><Check size={16} aria-hidden="true" />Setujui pengajuan</button>}
        {canReject && <button type="button" onClick={() => view('reject', lastTrigger.current ?? undefined)}><X size={16} aria-hidden="true" />Tolak pengajuan</button>}
      </div>
    </>}
    <dialog ref={dialog} className="requests-drawer" aria-labelledby={titleId} onClose={closed}>
      <header className="requests-drawer-head">
        <div><h2 id={titleId}>Detail pengajuan</h2><p>{reference || 'Tanpa nomor'}</p></div>
        <button type="button" className="requests-icon-button" aria-label="Tutup detail" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
      </header>
      {open && state.status === 'loading' && <p className="requests-drawer-state" role="status">Memuat detail pengajuan…</p>}
      {open && state.status === 'error' && <div className="requests-drawer-state"><p role="alert">Detail pengajuan belum dapat dimuat.</p><button className="requests-button" type="button" onClick={loadDetail}>Coba lagi</button></div>}
      {open && state.status === 'ready' && <RequestDetailBody detail={state.detail} csrfToken={csrfToken} onComplete={loadDetail} initial={initial} />}
    </dialog>
  </>;
}

const STATUS_ICONS = { OPEN: Clock3, APPROVED: CircleCheck, REJECTED: CircleX, POSTING: Send } as const;

function RequestDetailBody({ detail, csrfToken, onComplete, initial }: { detail: Detail; csrfToken: string; onComplete: () => void; initial: 'view' | 'approve' | 'reject' }) {
  const { row, writable, canDecide, legacy, shared, linkRequired } = detail;
  const amount = requestAmount(row.detail.requested);
  const version = row.version;
  const reason = row.detail.rejection;
  const delta = requestDifference(row.detail.previous, row.detail.requested);
  const StatusIcon = row.status && Object.hasOwn(STATUS_ICONS, row.status) ? STATUS_ICONS[row.status as keyof typeof STATUS_ICONS] : null;
  return <>
    <div className="requests-drawer-body">
      <section className="req-lead" aria-label="Ringkasan perubahan">
        <div className="req-lead-member">
          <div><strong>{row.member.name || 'Nama tidak tercatat'}</strong><span>{['NIK ' + (row.member.nik || '—'), row.member.section].filter(Boolean).join(' · ')}</span></div>
          {StatusIcon ? <span className="requests-status" data-status={row.status}><StatusIcon size={14} aria-hidden="true" />{requestStatus(row.status)}</span> : <StatusBadge value={row.status} label={requestStatus(row.status)} />}
        </div>
        <div className="req-change">
          <h3>{row.detail.savingsType || 'Jenis simpanan tidak tercatat'}</h3>
          <dl>
            <div><dt>Potongan lama</dt><dd>{requestAmount(row.detail.previous)}</dd></div>
            <ArrowRight size={20} aria-hidden="true" />
            <div><dt>Potongan diajukan</dt><dd className="requests-money">{amount}</dd></div>
          </dl>
          <p><span>Selisih <strong data-change={delta.tone}>{delta.label}</strong></span><span>Mulai <strong>{requestMonth(row.detail.effective)}</strong></span></p>
        </div>
      </section>
      <section><h3>Rincian pengajuan</h3>
        <dl className="req-rows">
          <div><dt>Tanggal pengajuan</dt><dd>{requestStamp(row.docDate?.slice(0, 10))}</dd></div>
          <div><dt>Dikirim lewat</dt><dd>{REQUEST_CHANNEL_LABELS[row.channel]}</dd></div>
          {row.detail.createdAt && <div><dt>Dicatat</dt><dd>{requestStamp(row.detail.createdAt)}</dd></div>}
          {row.detail.updatedAt && <div><dt>Diperbarui</dt><dd>{requestStamp(row.detail.updatedAt)}</dd></div>}
          {row.detail.postedAt && <div><dt>Diposting</dt><dd>{requestStamp(row.detail.postedAt)}</dd></div>}
          {reason && <div><dt>Alasan penolakan</dt><dd>{reason}</dd></div>}
        </dl>
      </section>
    </div>
    <footer className="requests-drawer-footer">
      {row.canApprove || row.canReject
        ? <MemberRequestActions type={row.type} docNo={row.docNo} version={version} outcome={`Potongan ${row.detail.savingsType ?? 'simpanan'} ${row.member.name || 'anggota'} langsung berubah dari ${requestAmount(row.detail.previous)} menjadi ${amount}.`}
          canApprove={row.canApprove} canReject={row.canReject} csrfToken={csrfToken} writable={writable} onComplete={onComplete} initial={initial} />
        : row.status === 'OPEN' && <p className="req-note"><Info size={18} aria-hidden="true" /><span>{legacy === 'legacy-active' && !shared ? 'Proses pengajuan ini di KOSIPA lama.' : !writable ? 'Writer native untuk pengajuan ini belum aktif.' : linkRequired ? 'Akun Anda belum ditautkan ke akun KOSIPA. Minta administrator menautkannya di Pengaturan agar dapat memutuskan pengajuan.' : !canDecide ? 'Akun Anda memiliki akses lihat untuk pengajuan ini.' : 'Tindakan native belum tersedia untuk pengajuan ini.'}</span></p>}
    </footer>
  </>;
}
