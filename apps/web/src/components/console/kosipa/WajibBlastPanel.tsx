'use client';
import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Send, Square, X } from 'lucide-react';
import { WAJIB_LINK_DAYS } from '@koperasi/domain/kosipa/savings-policy';
import { BLAST_BATCH_MAX, BLAST_SKIP_REASON, SECURE_REFUSAL, blastMessageBody, secureMessageBody, wibDate, type BlastLinkKind, type BlastSkipReason, type Selection } from '@koperasi/domain/kosipa/wajib-link';
import type { BlastBatch, BlastResult, WajibBlastStatus } from '@koperasi/application/kosipa/wajib-link';

const API = '/api/kosipa/wajib-link/blast';
const UNAVAILABLE: Record<string, string> = {
  UNCONFIGURED: 'Pengiriman otomatis belum diaktifkan di server (API WhatsApp belum dikonfigurasi).',
  NOT_ALLOWED: 'Akun ini belum termasuk daftar petugas yang boleh mengirim otomatis.',
  GATEWAY_UNAVAILABLE: 'Layanan WhatsApp API sedang tidak dapat dihubungi. Coba lagi beberapa saat lagi.',
  STATUS_FAILED: 'Status pengiriman tidak dapat dibaca. Muat ulang halaman ini.',
  TEMPLATE_UNSUPPORTED: 'Template WhatsApp sudah disetujui tetapi isinya tidak cocok dengan link ini (variabel atau tombol URL). Hubungi administrator sistem.',
  SECURE_UNCONFIGURED: 'Pengiriman lewat Octopush WA hanya untuk link pribadi, tetapi link pribadi atau pengiriman OTP belum dikonfigurasi di server.',
  SECURE_NOT_ALLOWED: 'Pengiriman lewat Octopush WA hanya untuk link pribadi, dan akun ini belum diberi izin membuat link pribadi.',
};
const ERRORS: Record<string, string> = {
  FORBIDDEN: 'Akun ini tidak memiliki izin untuk mengirim otomatis.',
  CSRF: 'Sesi berubah. Muat ulang halaman lalu coba lagi.',
  BLAST_RATE_LIMITED: 'Terlalu banyak pengiriman dalam 10 menit. Tunggu sebentar lalu lanjutkan.',
  BLAST_MODE_CHANGED: 'Status template WhatsApp baru saja berubah. Periksa pratinjau terbaru lalu kirim lagi.',
  BLAST_DEADLINE_INVALID: 'Isi batas pengajuan dengan tanggal hari ini atau sesudahnya.',
  BLAST_TEMPLATE_UNSUPPORTED: UNAVAILABLE.TEMPLATE_UNSUPPORTED,
  BLAST_GATEWAY_UNAVAILABLE: UNAVAILABLE.GATEWAY_UNAVAILABLE,
  BLAST_UNAVAILABLE: UNAVAILABLE.UNCONFIGURED,
  BLAST_QUOTA_UNKNOWN: 'Sisa kuota link tidak dapat dibaca, jadi tidak ada yang dikirim. Coba lagi beberapa saat lagi.',
  BLAST_SECURE_UNAVAILABLE: 'Link pribadi belum aktif di server atau akun ini tidak berwenang membuat link pribadi.',
};
const errorText = (code: string) => ERRORS[code] ?? 'Layanan belum dapat dihubungi. Coba lagi beberapa saat lagi.';
const HALTED: Record<string, string> = {
  TIMEOUT: 'WhatsApp API tidak menjawab tepat waktu', UNREACHABLE: 'WhatsApp API tidak dapat dihubungi', HTTP_401: 'API key ditolak', HTTP_403: 'API key tidak punya akses',
  HTTP_429: 'batas kirim WhatsApp API tercapai', SENDER_NOT_CONNECTED: 'nomor pengirim tidak terhubung di api.co.id',
  META_132001: 'Meta tidak menemukan template untuk bahasa yang dipilih (132001). Periksa akun pengirim, nama template, dan bahasa sebelum mencoba lagi',
  OWA_SENDER_NOT_READY: 'nomor pengirim di Octopush WA belum siap (periksa koneksinya)',
  OWA_CONTENT_NOT_APPROVED: 'konten di Octopush WA belum atau tidak lagi disetujui',
  OWA_UNAUTHENTICATED: 'API key Octopush WA ditolak', OWA_FORBIDDEN: 'API key Octopush WA tidak punya akses', OWA_RATE_LIMITED: 'batas permintaan Octopush WA tercapai',
  OWA_INVALID_INPUT: 'Octopush WA menolak isian (periksa ID pengirim, ID konten, dan variabelnya)',
  DAILY_LINK_LIMIT: 'batas link per 24 jam tercapai, sisanya disimpan untuk kode OTP. Lanjutkan setelah kuota tersedia lagi',
  ACTIVATION_BLOCKED: 'pembuatan link pribadi sedang dinonaktifkan (intake OFF)', SECURE_LINK_UNAVAILABLE: 'layanan link pribadi tidak dapat dihubungi',
};
/** api.co.id answers NotFound ("Customer not found") when a free-form message goes to a number that never wrote to the sender. */
const GATEWAY_REASON: Record<string, string> = {
  APICOID_NOTFOUND: 'Anggota belum pernah chat ke nomor koperasi, jadi pesan tanpa template tidak bisa dikirim (tunggu template disetujui)',
  OWA_CONSENT_REQUIRED: 'Belum ada persetujuan kategori Layanan di Octopush WA', OWA_RECIPIENT_SUPPRESSED: 'Anggota meminta tidak dikirimi (daftar tahan di Octopush WA)',
};
const reasonText = (r?: string) => (r && r in BLAST_SKIP_REASON ? BLAST_SKIP_REASON[r as BlastSkipReason] : r && r in SECURE_REFUSAL ? `Link pribadi tidak dibuat: ${SECURE_REFUSAL[r]}` : r ? GATEWAY_REASON[r] ?? `Ditolak WhatsApp API (${r})` : '');
const SECURE_OFF: Record<string, string> = {
  UNCONFIGURED: 'Link pribadi atau pengiriman OTP WhatsApp belum dikonfigurasi di server.',
  NOT_ALLOWED: 'Akun ini belum diberi izin membuat link pribadi (kebijakan operator Link pengajuan simpanan).',
  TEMPLATE_UNSUPPORTED: 'Variabel atau tombol template tidak sesuai dengan format link pribadi.',
};
/** Template text with {{1}} = name and {{2}} = deadline, for the preview only. */
const fill = (text: string, deadline: string) => text.replace(/\{\{\s*1\s*\}\}/g, '[nama anggota]').replace(/\{\{\s*2\s*\}\}/g, deadline || '[batas pengajuan]');
const deadlineLabel = (v: string) => (v ? `${new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${v}T00:00:00Z`))}, 23.59` : '');

type Run = { total: number; position: number; sent: number; queued: number; failed: number; skipped: number; issues: BlastResult[]; running: boolean; halted: string | null; done: boolean };

export function WajibBlastPanel({ csrfToken, selection, count, template, templateError, prominent = false, onFinished }: {
  csrfToken: string; selection: Selection; count: number; template: string; templateError: string | null; prominent?: boolean; onFinished: () => void;
}) {
  const [status, setStatus] = useState<WajibBlastStatus | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [deadline, setDeadline] = useState('');
  const [resend, setResend] = useState(false);
  const [kind, setKind] = useState<BlastLinkKind>('SHARED');
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState('');
  const stop = useRef(false);
  const [unread, setUnread] = useState(false);
  const [refresh, setRefresh] = useState(0);   // the quota changes with every run

  useEffect(() => {
    let current = true;
    fetch(API, { cache: 'no-store', headers: { 'X-CSRF-Token': csrfToken } }).then((r) => (r.ok ? r.json() as Promise<WajibBlastStatus> : null)).then((s) => { if (current) { setStatus(s); setUnread(!s); } }).catch(() => { if (current) { setStatus(null); setUnread(true); } });
    return () => { current = false; };
  }, [csrfToken, refresh]);

  // Where this panel is the only way to send, a reason it is closed must not be missed.
  if (!status) return prominent && unread ? <p className="wl-error" role="alert" data-testid="wl-blast-off">{UNAVAILABLE.STATUS_FAILED}</p> : null;
  if (!status.available) return <p className={prominent ? 'wl-error' : 'wl-blast-off'} role={prominent ? 'alert' : undefined} data-testid="wl-blast-off">{UNAVAILABLE[status.reason]}</p>;

  const today = wibDate(new Date());
  const secureOnly = !!status.secureOnly;
  const secure = (secureOnly || kind === 'SECURE') && status.secure.available ? status.secure : null;
  const mode = secure ? secure.mode : status.mode;
  const deadlineMissing = !secure && status.needsDeadline && (!deadline || deadline < today);
  const quota = status.quota ?? null;
  const blocked = count === 0 || (!!quota && !quota.left) || !!templateError || deadlineMissing || !!run?.running;

  async function start() {
    if (!status?.available || blocked) return;
    setConfirming(false); setError(''); stop.current = false;
    let state: Run = { total: count, position: 0, sent: 0, queued: 0, failed: 0, skipped: 0, issues: [], running: true, halted: null, done: false };
    setRun(state);
    let cursor = 0;
    try {
      while (!stop.current) {
        const r = await fetch(API, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: JSON.stringify({ selection, cursor, limit: BLAST_BATCH_MAX, linkKind: secure ? 'SECURE' : 'SHARED', text: template, mode, deadline: !secure && status.needsDeadline ? deadline : undefined, resend }) });
        if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'UNAVAILABLE');
        const batch = await r.json() as BlastBatch;
        cursor = batch.cursor;
        state = { ...state, position: state.position + batch.results.length,
          sent: state.sent + batch.results.filter((x) => x.outcome === 'SENT').length,
          queued: state.queued + batch.results.filter((x) => x.outcome === 'QUEUED').length,
          failed: state.failed + batch.results.filter((x) => x.outcome === 'FAILED').length,
          skipped: state.skipped + batch.results.filter((x) => x.outcome === 'SKIPPED').length,
          issues: [...state.issues, ...batch.results.filter((x) => x.outcome === 'FAILED' || x.outcome === 'SKIPPED')].slice(-300), halted: batch.halted, done: batch.done };
        setRun(state);
        if (batch.done || batch.halted || batch.results.length === 0) break;
      }
    } catch (e) { setError(errorText((e as Error).message)); }
    setRun({ ...state, running: false });
    setRefresh((n) => n + 1);
    onFinished();
  }

  const preview = secure
    ? (secure.mode === 'TEMPLATE' && secure.template
      ? [secure.template.header, secure.template.body.replace(/\{\{\s*1\s*\}\}/g, '[nama anggota]').replace(/\{\{\s*2\s*\}\}/g, '[tanggal dan jam berakhir]').replace(/\{\{\s*3\s*\}\}/g, '[link pribadi anggota]')].filter(Boolean).join('\n\n')
      : secureMessageBody('[nama anggota]', '[tanggal dan jam berakhir]'))
    : status.mode === 'TEMPLATE' && status.template
      ? [status.template.header, fill(status.template.body, deadlineLabel(deadline))].filter(Boolean).join('\n\n')
      : blastMessageBody(template);
  const buttonText = secure && secure.mode === 'TEMPLATE' ? secure.template?.buttonText : status.buttonText;
  const failedOrSkipped = run?.issues ?? [];
  return (
    <div className="wl-blast" role="region" aria-labelledby="wl-blast-title" data-testid="wl-blast">
      <header>
        <h3 id="wl-blast-title">Kirim otomatis lewat WhatsApp API</h3>
        <span className="wl-mode" data-mode={mode}>{secureOnly ? 'Konten Octopush WA' : mode === 'TEMPLATE' ? 'Template disetujui' : secure ? 'Pesan bertombol (template belum disetujui)' : 'Pesan dari kolom teks'}</span>
      </header>
      <p className="wl-blast-note">
        Dikirim dari nomor koperasi <strong>{status.sender}</strong> ke setiap anggota terpilih yang nomornya valid, satu per satu; tidak perlu membuka WhatsApp.
        {secureOnly && <> Pesan masuk antrean dulu dan keluar mengikuti batas pengirim di Octopush WA. Hanya anggota yang persetujuan kategori Layanannya sudah tercatat di Octopush WA yang dikirimi.</>}
        {!secure && status.mode === 'MESSAGE' && <> Template <code>{status.template?.name ?? '—'}</code> {status.template ? <>masih berstatus <strong>{status.template.status}</strong></> : 'belum ada'}, jadi yang dikirim adalah teks di kolom pesan dengan tombol “{status.buttonText}”. <strong>Aturan WhatsApp: pesan seperti ini hanya sampai ke anggota yang mengirim chat ke nomor koperasi dalam 24 jam terakhir.</strong> Untuk blast ke banyak anggota, tunggu template disetujui Meta.</>}
      </p>
      {quota && <p className="wl-quota" data-testid="wl-quota">Sisa kuota link: <strong>{quota.left === null ? 'tidak terbaca' : `${quota.left.toLocaleString('id-ID')} dari ${quota.max.toLocaleString('id-ID')}`}</strong> per 24 jam. Sisa batas harian WhatsApp disimpan untuk kode OTP.</p>}
      <fieldset className="wl-kind" disabled={!!run?.running}>
        <legend>Jenis link</legend>
        {!secureOnly && <label><input type="radio" name="wl-kind" checked={kind === 'SHARED'} onChange={() => setKind('SHARED')} />Link bersama (anggota masuk dengan akun S-MART)</label>}
        <label><input type="radio" name="wl-kind" checked={secureOnly || kind === 'SECURE'} onChange={() => setKind('SECURE')} disabled={!status.secure.available} data-testid="wl-kind-secure" />Link pribadi tanpa login (berlaku {WAJIB_LINK_DAYS} hari sejak diterbitkan, OTP lewat WhatsApp)</label>
        {!status.secure.available && <small>{SECURE_OFF[status.secure.reason]}</small>}
        {secure && <small>Setiap anggota terpilih dibuatkan link pribadi baru (link lama anggota itu dicabut). OTP dikirim ke nomor WhatsApp yang terdaftar di data anggota. Sistem melewati anggota yang nomornya tidak valid, masih memiliki pengajuan terbuka, atau tidak memiliki potongan Wajib aktif. Link yang gagal terkirim langsung dicabut lagi.{secure.mode === 'MESSAGE' && <> Template link pribadi belum disetujui Meta, jadi pesan hanya sampai ke anggota yang chat ke nomor koperasi dalam 24 jam terakhir.</>}</small>}
      </fieldset>
      {status.testRecipients != null && <p className="wl-blast-test">Lingkungan uji. Pengiriman terbatas pada {status.testRecipients} nomor uji.</p>}

      <div className="wl-blast-form">
        {!secure && status.needsDeadline && <label className="wl-field"><span>Batas pengajuan (WIB, untuk teks template)</span>
          <input type="date" value={deadline} min={today} onChange={(e) => setDeadline(e.target.value)} aria-invalid={deadlineMissing} disabled={!!run?.running} /></label>}
        <label className="wl-check"><input type="checkbox" checked={resend} onChange={(e) => setResend(e.target.checked)} disabled={!!run?.running} />{secureOnly ? 'Kirim ulang ke anggota yang link pribadinya masih berlaku (link lama diganti)' : 'Kirim ulang ke anggota yang sudah dikirimi dalam 24 jam terakhir'}</label>
      </div>
      <h4 className="wl-preview-title">Pratinjau pesan</h4>
      {secure?.mode === 'TEMPLATE' && /\be-?mail\b/i.test(preview) && (
        <p className="wl-error" role="alert">Template ini masih menyebut email. OTP dikirim lewat WhatsApp. Perbarui template di penyedia WhatsApp sebelum mengirim link.</p>
      )}
      <div className="wl-preview" data-testid="wl-blast-preview">{preview}{buttonText && <span className="wl-preview-btn">{buttonText}</span>}</div>

      {!confirming && !run?.running && (
        <div className="wl-actions">
          <button type="button" className="wl-btn wl-btn-wa" disabled={blocked} onClick={() => setConfirming(true)} data-testid="wl-blast-start"><Send size={15} aria-hidden="true" />Kirim otomatis ke {count.toLocaleString('id-ID')} anggota</button>
          {count === 0 && <small>Pilih anggota dulu di tabel di bawah.</small>}
          {quota && count > (quota.left ?? 0) && <small data-testid="wl-quota-short">{quota.left === null ? ERRORS.BLAST_QUOTA_UNKNOWN : quota.left === 0 ? 'Kuota link 24 jam sudah habis. Lanjutkan setelah kuota tersedia lagi.' : `Pilihan melebihi sisa kuota. Pengiriman berhenti setelah ${quota.left.toLocaleString('id-ID')} link; lanjutkan setelah kuota tersedia lagi.`}</small>}
          {deadlineMissing && count > 0 && <small>Isi batas pengajuan dulu.</small>}
        </div>
      )}
      {confirming && (
        <div className="wl-confirm" role="alertdialog" aria-labelledby="wl-confirm-text">
          <p id="wl-confirm-text">Kirim pesan WhatsApp ke <strong>{count.toLocaleString('id-ID')} anggota</strong> dari nomor {status.sender}? Pesan yang sudah terkirim tidak dapat ditarik kembali.</p>
          <div className="wl-actions">
            <button type="button" className="wl-btn wl-btn-wa" onClick={() => void start()} data-testid="wl-blast-confirm"><Send size={15} aria-hidden="true" />Ya, kirim sekarang</button>
            <button type="button" className="wl-btn" onClick={() => setConfirming(false)}><X size={15} aria-hidden="true" />Batal</button>
          </div>
        </div>
      )}

      {run && (
        <div className="wl-blast-run">
          <p aria-live="polite" data-testid="wl-blast-progress">
            {run.running && <LoaderCircle size={14} className="wl-spin" aria-hidden="true" />} {Math.min(run.position, run.total).toLocaleString('id-ID')}/{run.total.toLocaleString('id-ID')} diproses · {secureOnly ? <>{run.queued} antre</> : <>{run.sent} terkirim</>} · {run.failed} gagal · {run.skipped} dilewati
          </p>
          <div className="mform-progress-bar" aria-hidden="true"><span style={{ width: `${run.total ? Math.min(100, (run.position / run.total) * 100) : 100}%` }} /></div>
          {run.running && <button type="button" className="wl-btn" onClick={() => { stop.current = true; }}><Square size={14} aria-hidden="true" />Hentikan setelah batch ini</button>}
          {!run.running && run.halted && <p className="wl-error" role="alert">Pengiriman dihentikan: {HALTED[run.halted] ?? `ditolak WhatsApp API (${run.halted})`}. Anggota yang belum diproses tidak dikirimi.</p>}
          {!run.running && !run.halted && <p className="mform-muted">{run.done ? 'Selesai.' : 'Dihentikan.'} {secureOnly
            ? '“Antre” berarti diterima Octopush WA, belum tentu terkirim. Status kirim dan sampai dapat dicek di riwayat pesan Octopush WA.'
            : '“Terkirim” berarti diterima WhatsApp API; status sampai ke HP anggota dapat dicek di dasbor api.co.id.'}</p>}
          {failedOrSkipped.length > 0 && <details className="wl-skipped"><summary>Gagal atau dilewati ({failedOrSkipped.length})</summary>
            <ul>{failedOrSkipped.slice(-100).map((l) => <li key={l.id}>{l.name} <small>{l.masked}</small>: {l.outcome === 'FAILED' ? 'Gagal — ' : ''}{reasonText(l.reason)}</li>)}</ul></details>}
          {!run.running && <button type="button" className="mform-link" onClick={() => setRun(null)}><X size={14} aria-hidden="true" />Tutup ringkasan</button>}
        </div>
      )}
      {error && <p className="wl-error" role="alert">{error}</p>}
    </div>
  );
}
