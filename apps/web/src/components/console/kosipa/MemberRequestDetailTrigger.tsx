'use client';

import { EllipsisVertical, Eye, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import type { MemberRequestDetail } from '@koperasi/application/kosipa/commands/member-request';
import { StatusBadge } from './KosipaUI';
import { MemberRequestActions } from './MemberRequestActions';
import { REQUEST_CHANNEL_LABELS, requestAmount, requestDifference, requestMonth, requestStatus } from './member-request-display';

type Detail = MemberRequestDetail;
type DetailState = { status: 'loading' | 'error' } | { status: 'ready'; detail: Detail };

export function MemberRequestDetailTrigger({ id, type, reference, csrfToken, canApprove, canReject }: {
  id: number; type: 'loan' | 'deduction'; reference: string; csrfToken: string; canApprove: boolean; canReject: boolean;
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
  const isLoan = type === 'loan';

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
        {canApprove && <button type="button" onClick={() => view('approve', lastTrigger.current ?? undefined)}>Setujui pengajuan</button>}
        {canReject && <button type="button" onClick={() => view('reject', lastTrigger.current ?? undefined)}>Tolak pengajuan</button>}
      </div>
    </>}
    <dialog ref={dialog} className="requests-drawer" aria-labelledby={titleId} onClose={closed}>
      <header className="requests-drawer-head">
        <div><h2 id={titleId}>Detail pengajuan</h2><p>{isLoan ? 'Pinjaman' : 'Perubahan potongan simpanan'}</p></div>
        <button type="button" className="requests-icon-button" aria-label="Tutup detail" onClick={() => dialog.current?.close()}><X size={20} aria-hidden="true" /></button>
      </header>
      {open && state.status === 'loading' && <p className="requests-drawer-state" role="status">Memuat detail pengajuan…</p>}
      {open && state.status === 'error' && <div className="requests-drawer-state"><p role="alert">Detail pengajuan belum dapat dimuat.</p><button className="requests-button" type="button" onClick={loadDetail}>Coba lagi</button></div>}
      {open && state.status === 'ready' && <RequestDetailBody detail={state.detail} csrfToken={csrfToken} onComplete={loadDetail} initial={initial} />}
    </dialog>
  </>;
}

function RequestDetailBody({ detail, csrfToken, onComplete, initial }: { detail: Detail; csrfToken: string; onComplete: () => void; initial: 'view' | 'approve' | 'reject' }) {
  const { row, writable, canDecide, legacy } = detail;
  const isLoan = row.type === 'loan';
  const amount = requestAmount(isLoan ? row.detail.amount : row.detail.requested);
  const version = row.version;
  const reason = row.detail.rejection;
  return <>
    <div className="requests-drawer-body">
      <section><h3>Informasi Pengajuan</h3><dl>
        <div><dt>No. Pengajuan</dt><dd>{row.docNo || '—'}</dd></div>
        <div><dt>Tanggal</dt><dd>{row.docDate?.slice(0, 10) || '—'}</dd></div>
        <div><dt>Kanal</dt><dd>{REQUEST_CHANNEL_LABELS[row.channel]}</dd></div>
        <div><dt>Status</dt><dd><StatusBadge value={row.status} label={requestStatus(row.status)} /></dd></div>
      </dl></section>
      <section><h3>Informasi Anggota</h3><dl>
        <div><dt>Nama</dt><dd>{row.member.name || '—'}</dd></div>
        <div><dt>NIK</dt><dd>{row.member.nik || '—'}</dd></div>
        <div><dt>Bagian</dt><dd>{row.member.section || '—'}</dd></div>
      </dl></section>
      <section><h3>{isLoan ? 'Informasi Pinjaman' : 'Informasi Simpanan'}</h3><dl>
        {isLoan ? <>
          <div><dt>Jenis pinjaman</dt><dd>{row.detail.product || '—'}</dd></div>
          <div><dt>Nominal</dt><dd className="requests-money">{amount}</dd></div>
          <div><dt>Tenor</dt><dd>{row.detail.months ? `${row.detail.months} bulan` : '—'}</dd></div>
          <div><dt>Keperluan</dt><dd>{row.detail.purpose || '—'}</dd></div>
          <div><dt>Dokumen pinjaman</dt><dd>{row.detail.converted ? 'Tercatat' : 'Belum tercatat'}</dd></div>
          <div><dt>Status pencairan tercatat</dt><dd>{row.detail.disbursementStatus || '—'}</dd></div>
          {row.detail.disbursedAt && <div><dt>Tanggal pencairan</dt><dd>{row.detail.disbursedAt}</dd></div>}
        </> : <>
          <div><dt>Jenis simpanan</dt><dd>{row.detail.savingsType || '—'}</dd></div>
          <div><dt>Potongan lama pada pengajuan</dt><dd>{requestAmount(row.detail.previous)}</dd></div>
          <div><dt>Potongan diajukan</dt><dd className="requests-money">{amount}</dd></div>
          <div><dt>Selisih</dt><dd>{requestDifference(row.detail.previous, row.detail.requested).label}</dd></div>
          <div><dt>Periode dimohonkan</dt><dd>{requestMonth(row.detail.effective)}</dd></div>
        </>}
      </dl></section>
      <section><h3>Riwayat Pengajuan</h3>
        <dl>
          {row.detail.createdAt && <div><dt>Dicatat</dt><dd>{row.detail.createdAt}</dd></div>}
          {row.detail.updatedAt && <div><dt>Diperbarui</dt><dd>{row.detail.updatedAt}</dd></div>}
          {row.detail.postedAt && <div><dt>Diposting</dt><dd>{row.detail.postedAt}</dd></div>}
          {reason && <div><dt>Alasan penolakan</dt><dd>{reason}</dd></div>}
        </dl>
        {!reason && !row.detail.createdAt && !row.detail.updatedAt && !row.detail.postedAt && <p>Riwayat keputusan tambahan belum tersedia di halaman ini.</p>}
      </section>
    </div>
    <footer className="requests-drawer-footer">
      {row.canApprove || row.canReject
        ? <MemberRequestActions type={row.type} docNo={row.docNo} version={version} summary={`${row.member.name} · ${isLoan ? row.detail.product ?? 'Pinjaman' : row.detail.savingsType ?? 'Simpanan'} · ${amount}`}
          canApprove={row.canApprove} canReject={row.canReject} csrfToken={csrfToken} writable={writable} onComplete={onComplete} initial={initial} />
        : row.status === 'OPEN' && <p>{legacy === 'legacy-active' ? 'Proses pengajuan ini di KOSIPA lama.' : !writable ? 'Writer native untuk pengajuan ini belum aktif.' : !canDecide ? 'Akun Anda memiliki akses lihat untuk pengajuan ini.' : 'Tindakan native belum tersedia untuk pengajuan ini.'}</p>}
    </footer>
  </>;
}
