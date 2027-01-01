'use client';

import { Check, CircleAlert, LoaderCircle, X } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { useHydrated } from '../../use-hydrated';
import { rememberFlash } from './member-flash';
import { postJson } from './deposit-ui';

/** Messages of the member-request screen (P1). The server enforces every rule; these only explain its codes. */
export const REQUEST_MESSAGES: Record<string, string> = {
  REQUEST_STATUS_INVALID: 'Pengajuan ini sudah diproses (disetujui atau ditolak). Muat ulang halaman.',
  REQUEST_ALREADY_CONVERTED: 'Pengajuan ini sudah dijadikan pinjaman di KOSIPA lama, jadi tidak dapat ditolak di sini.',
  REQUEST_TYPE_UNSUPPORTED: 'Jenis pengajuan ini tidak diproses di sini (hanya Simpanan Wajib / Sukarela).',
  REQUEST_EVIDENCE_MISSING: 'Bukti pengajuan dari tautan pribadi (tanda tangan dan persetujuan anggota) belum lengkap, jadi belum dapat disetujui. Minta anggota menyelesaikan pengajuannya lewat tautan yang sama.',
  REQUEST_MEMBER_INVALID: 'Data anggota untuk NIK ini tidak tunggal atau anggota sudah keluar. Periksa di direktori anggota.',
  REQUEST_NIK_TOO_LONG: 'NIK anggota lebih dari 10 karakter sehingga tidak muat di kolom potongan simpanan. Hubungi administrator.',
  REQUEST_AMOUNT_INVALID: 'Nominal tidak valid: harus Rupiah bulat, dan Simpanan Wajib hanya boleh naik.',
  REQUEST_STATE_INCONSISTENT: 'Data pengajuan tidak konsisten (nomor ganda atau tanggal kosong). Periksa di KOSIPA.',
  NOT_FOUND: 'Pengajuan tidak ditemukan. Muat ulang halaman.',
  STALE: 'Pengajuan ini baru saja berubah (oleh orang lain atau layar lama). Muat ulang halaman lalu ulangi.',
  REASON_INVALID: 'Alasan wajib diisi (5–200 karakter).',
  FORBIDDEN: 'Akun Anda tidak berwenang untuk tindakan ini.',
  WRITE_DISABLED: 'Pemrosesan pengajuan belum diaktifkan di lingkungan ini. Tidak ada yang disimpan.',
  WRITE_NOT_CONFIGURED: 'Penulisan pengajuan belum dikonfigurasi di lingkungan ini. Tidak ada yang disimpan.',
  LEGACY_ACTIVE: 'Layar pengajuan di KOSIPA lama aktif kembali, jadi perubahan di sini ditolak. Hubungi operator.',
  BUSY_RETRY: 'Sistem sedang sibuk. Coba lagi; permintaan yang sama tidak akan tercatat dua kali.',
  IDEMPOTENCY_CONFLICT: 'Permintaan bentrok dengan pengiriman sebelumnya. Muat ulang halaman lalu ulangi.',
  NETWORK: 'Koneksi terputus. Coba lagi; permintaan yang sama tidak akan tercatat dua kali.',
};
const RETRY_SAME_KEY = new Set(['BUSY_RETRY', 'NETWORK', 'KOSIPA_UNAVAILABLE']);

/** Approve (deduction changes only, with an explicit confirmation) or reject (mandatory reason) one OPEN member request. */
export function MemberRequestActions({ type, docNo, version, outcome, canApprove, canReject, csrfToken, writable, onComplete, initial = 'view' }: {
  type: 'loan' | 'deduction'; docNo: string; version: string; outcome: string; canApprove: boolean; canReject: boolean; csrfToken: string; writable: boolean; onComplete?: () => void; initial?: 'view' | 'approve' | 'reject';
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [mode, setMode] = useState<'idle' | 'approve' | 'reject'>(initial !== 'view' && (initial === 'approve' ? canApprove : canReject) ? initial : 'idle');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef<{ form: string; key: string } | null>(null);
  const locked = !hydrated || !writable || busy !== null;
  const id = docNo.replace(/[^A-Za-z0-9]/g, '');

  async function send(action: 'approve' | 'reject') {
    if (locked || (action === 'approve' ? !canApprove : !canReject)) return;
    setBusy(action); setError(null);
    const body = { expectedVersion: version, ...(action === 'reject' ? { reason } : {}) };
    const form = `${docNo}:${action}:${JSON.stringify(body)}`;
    if (attempt.current?.form !== form) attempt.current = { form, key: crypto.randomUUID() };
    const r = await postJson(`/api/kosipa/member-requests/${type}/${encodeURIComponent(docNo)}/${action}`, csrfToken, { ...body, idempotencyKey: attempt.current.key });
    setBusy(null);
    if (!RETRY_SAME_KEY.has(r.code)) attempt.current = null;
    if (r.ok) { rememberFlash('list', action === 'approve' ? `${docNo} disetujui.` : `${docNo} ditolak.`); setMode('idle'); onComplete?.(); router.refresh(); }
    else setError(REQUEST_MESSAGES[r.code] ?? 'Tindakan tidak dapat diproses.');
  }

  if (!canApprove && !canReject) return null;
  const back = <button type="button" className="req-act" disabled={busy !== null} autoFocus={mode === 'approve'} onClick={() => { setMode('idle'); setError(null); }}>Batal</button>;
  return (
    <div className="req-decision">
      {error && <p className="req-decision-error" role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{error}</span></p>}
      {mode === 'idle' && (
        <div className="req-acts">
          {canReject && <button type="button" className="req-act" data-tone="danger" disabled={locked} onClick={() => { setMode('reject'); setReason(''); }}><X size={18} aria-hidden="true" />Tolak</button>}
          {canApprove && <button type="button" className="req-act" data-tone="primary" disabled={locked} onClick={() => setMode('approve')}><Check size={18} aria-hidden="true" />Setujui</button>}
        </div>
      )}
      {mode === 'approve' && (
        <div role="group" aria-label={`Konfirmasi persetujuan ${docNo}`}>
          <h3>Setujui pengajuan ini?</h3>
          <p>{outcome} Persetujuan tidak dapat dibatalkan dari halaman ini.</p>
          <div className="req-acts">
            {back}
            <button type="button" className="req-act" data-tone="primary" disabled={locked} onClick={() => void send('approve')}>
              {busy ? <LoaderCircle className="req-spin" size={18} aria-hidden="true" /> : <Check size={18} aria-hidden="true" />}{busy ? 'Menyimpan' : 'Ya, setujui'}</button>
          </div>
        </div>
      )}
      {mode === 'reject' && (
        <form aria-label={`Tolak ${docNo}`} onSubmit={(e) => { e.preventDefault(); void send('reject'); }}>
          <h3>Tolak pengajuan ini?</h3>
          <label htmlFor={`req-reason-${id}`}>Alasan penolakan</label>
          <input id={`req-reason-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={200} required autoComplete="off" aria-describedby={`req-hint-${id}`} autoFocus />
          <p id={`req-hint-${id}`} className="req-hint">Wajib diisi, 5 sampai 200 karakter. Potongan anggota tidak berubah.</p>
          <div className="req-acts">
            {back}
            <button type="submit" className="req-act" data-tone="danger-solid" disabled={locked || reason.trim().length < 5}>
              {busy ? <LoaderCircle className="req-spin" size={18} aria-hidden="true" /> : <X size={18} aria-hidden="true" />}{busy ? 'Menyimpan' : 'Ya, tolak'}</button>
          </div>
        </form>
      )}
    </div>
  );
}
