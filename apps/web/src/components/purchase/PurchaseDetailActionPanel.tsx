'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { formatRupiah, parseRupiahInput, rupiahFromSen } from '@koperasi/domain/money/rupiah';
import { toMinorUnits } from '@koperasi/domain/money';
import { BEFORE_BRANCH_CHANGE, BRANCH_CHANGED } from '@/features/pos/session-events';
import {
  previewPurchaseReturn, readPurchaseDetailCommandReply, type PurchaseReturnOption,
} from './detail-action-model';
import './purchase-detail-actions.css';

type Action = 'payment' | 'return' | 'cancel';
type Attempt = { commandKey: string; body: string; version: number };
type Phase = 'form' | 'submitting' | 'unknown' | 'checking' | 'success' | 'stale';
type Props = {
  csrfToken: string;
  purchaseId: number;
  version: number;
  today: string;
  purchaseDate: string;
  status: string;
  canEdit: boolean;
  canCancel: boolean;
  methods: string[];
  returnLines: PurchaseReturnOption[];
  totalSen: number;
  paidSen: number;
  baseQuantity: number | null;
};

const text: Record<Action, { open: string; submit: string; success: string }> = {
  payment: { open: 'Catat pembayaran', submit: 'Simpan pembayaran', success: 'Pembayaran supplier tersimpan.' },
  return: { open: 'Buat retur', submit: 'Simpan retur', success: 'Retur tersimpan dan stok telah dikurangi.' },
  cancel: { open: 'Batalkan pembelian', submit: 'Konfirmasi pembatalan', success: 'Pembelian dibatalkan.' },
};

const errorCopy: Record<string, string> = {
  FORBIDDEN: 'Akun Anda tidak memiliki izin untuk tindakan ini.',
  UNAUTHENTICATED: 'Sesi Anda telah berakhir.',
  CSRF: 'Sesi berubah. Buka kembali rincian pembelian.',
  NOT_FOUND: 'Pembelian tidak tersedia di cabang aktif.',
  INVALID_INPUT: 'Periksa kembali isian pembelian.',
  INVALID_PAYMENT: 'Periksa metode dan jumlah pembayaran.',
  INVALID_TRANSITION: 'Status pembelian telah berubah. Periksa rincian terbaru.',
  VERSION_CONFLICT: 'Pembelian telah berubah. Bandingkan isian Anda dengan rincian terbaru sebelum melanjutkan.',
  UNSUPPORTED_POLICY: 'Kondisi pembelian ini belum mendukung tindakan tersebut.',
  ITEM_LOCKED: 'Salah satu produk sedang menjalani stock opname.',
  ITEM_UNAVAILABLE: 'Salah satu produk sudah tidak tersedia.',
  SUPPLIER_UNAVAILABLE: 'Supplier sudah tidak aktif di cabang ini.',
  INSUFFICIENT_REVERSAL_STOCK: 'Stok saat ini tidak cukup untuk mengembalikan jumlah tersebut.',
  RETURN_QUANTITY_EXCEEDED: 'Jumlah retur melebihi sisa jumlah yang dapat dikembalikan.',
  HISTORICAL_RECONCILIATION_REQUIRED: 'Rincian riwayat perlu dicocokkan sebelum transaksi ini bisa dilanjutkan.',
  KEY_CONFLICT: 'Kode permintaan sudah dipakai. Periksa rincian terbaru.',
  AMBIGUOUS_MAPPING: 'Pemetaan stok produk perlu dicocokkan.',
  MONEY_OVERFLOW: 'Nominal melebihi batas yang dapat disimpan.',
  QUANTITY_OVERFLOW: 'Jumlah unit melebihi batas yang dapat disimpan.',
  PURCHASE_UNAVAILABLE: 'Layanan pembelian belum dapat memastikan hasil transaksi.',
  WRITER_FENCED: 'Pembelian di cabang ini sedang dikelola aplikasi lama atau dikunci untuk pemindahan. Tidak ada perubahan yang disimpan.',
};

const accessFailures = new Set(['UNAUTHENTICATED', 'FORBIDDEN', 'NOT_FOUND', 'CSRF', 'KEY_CONFLICT']);
const staleFailures = new Set(['VERSION_CONFLICT', 'INVALID_TRANSITION', 'RETURN_QUANTITY_EXCEEDED', 'KEY_CONFLICT']);
const money = (sen: number) => formatRupiah(rupiahFromSen(sen));

// H-05: a reversal lowers what is owed on this purchase once. Anything already paid beyond the new total is shown as
// supplier credit, never as a second refund claim.
function balanceAfter(newTotalSen: number, paidSen: number): string {
  const owed = newTotalSen - paidSen;
  if (owed > 0) return `Sisa tagihan menjadi ${money(owed)}.`;
  if (owed === 0) return 'Tidak ada tagihan tersisa.';
  return `Pembayaran yang sudah tercatat melebihi total baru. Selisih ${money(-owed)} menjadi kredit pemasok.`;
}
const number = new Intl.NumberFormat('id-ID');

export function PurchaseDetailActionPanel(props: Props) {
  const {
    csrfToken, purchaseId, version, today, purchaseDate, status, canEdit, canCancel, methods,
    returnLines, totalSen, paidSen, baseQuantity,
  } = props;
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const pending = useRef<Attempt | null>(null);
  const busy = useRef(false);
  const [picked, setPicked] = useState<{ action: Action; version: number } | null>(null);
  const [phase, setPhase] = useState<Phase>('form');
  const [error, setError] = useState('');
  const [committedVersion, setCommittedVersion] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [amount, setAmount] = useState('');
  const [quantities, setQuantities] = useState<Record<number, string>>({});
  const [replayAvailable, setReplayAvailable] = useState(false);
  const path = `/purchase/${purchaseId}`;
  const due = totalSen - paidSen;
  const remainingUnits = returnLines.length ? returnLines.reduce((sum, line) => sum + line.remaining, 0) : baseQuantity;
  const action = picked?.action;
  const returnPreview = action === 'return' ? previewPurchaseReturn(returnLines, quantities, totalSen) : null;
  const waiting = phase === 'submitting' || phase === 'checking';
  const unresolved = waiting || phase === 'unknown';

  useEffect(() => {
    if (!picked || !dialog.current || dialog.current.open) return;
    dialog.current.showModal();
  }, [picked]);

  useEffect(() => {
    if (error || phase === 'unknown' || phase === 'success') feedback.current?.focus();
  }, [error, phase]);

  useEffect(() => {
    if (!picked || phase === 'success' || (!dirty && !unresolved)) return;
    function protectDraft(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = '';
    }
    function confirmBranch(event: Event) {
      if (pending.current || (dirty && !window.confirm('Tinggalkan isian tindakan ini dan ganti cabang?'))) event.preventDefault();
    }
    function switchedBranch() {
      window.removeEventListener('beforeunload', protectDraft);
    }
    window.addEventListener('beforeunload', protectDraft);
    window.addEventListener(BEFORE_BRANCH_CHANGE, confirmBranch);
    window.addEventListener(BRANCH_CHANGED, switchedBranch);
    return () => {
      window.removeEventListener('beforeunload', protectDraft);
      window.removeEventListener(BEFORE_BRANCH_CHANGE, confirmBranch);
      window.removeEventListener(BRANCH_CHANGED, switchedBranch);
    };
  }, [picked, phase, dirty, unresolved]);

  function open(action: Action) {
    setPicked({ action, version });
    setPhase('form');
    setError('');
    setDirty(false);
    setAmount('');
    setQuantities({});
    setReplayAvailable(false);
  }

  function close() {
    if (busy.current || pending.current) return;
    if (dirty && phase !== 'success' && !window.confirm('Tutup dan buang isian tindakan ini?')) return;
    dialog.current?.close();
  }

  async function send(attempt: Attempt, request: 'submit' | 'lookup', recovering = false) {
    if (busy.current) return;
    busy.current = true;
    setError('');
    setPhase(request === 'lookup' ? 'checking' : 'submitting');
    try {
      const lookup = request === 'lookup';
      const target = lookup ? `/api/purchase/commands/${encodeURIComponent(attempt.commandKey)}` : '/api/purchase/commands';
      const response = await fetch(target, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(30000),
        ...(lookup ? {} : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
          body: attempt.body,
        }),
      });
      const body: unknown = await response.json().catch(() => null);
      const reply = readPurchaseDetailCommandReply(response.status, body, purchaseId, attempt.version, request);
      if (reply.kind === 'committed') {
        pending.current = null;
        setCommittedVersion(reply.result.version);
        setPhase('success');
        return;
      }
      if (reply.kind === 'rejected' && (!recovering || !accessFailures.has(reply.code))) {
        pending.current = null;
        setError(errorCopy[reply.code] ?? 'Tindakan tidak dapat disimpan. Periksa isian dan rincian pembelian.');
        setPhase(staleFailures.has(reply.code) ? 'stale' : 'form');
        return;
      }
      setReplayAvailable(lookup && response.status === 404);
      setPhase('unknown');
    } catch {
      setReplayAvailable(false);
      setPhase('unknown');
    } finally {
      busy.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!picked || pending.current || phase !== 'form') return;
    if (picked.version !== version) {
      setError(errorCopy.VERSION_CONFLICT);
      setPhase('stale');
      return;
    }
    const data = new FormData(event.currentTarget);
    const reason = String(data.get('reason') ?? '').trim();
    if (!reason) {
      setError('Isi alasan sebelum menyimpan.');
      return;
    }
    const commandKey = crypto.randomUUID();
    const common = { operation: picked.action, commandKey, purchaseId, expectedVersion: picked.version, reason, date: data.get('date') };
    let input: object = common;
    if (picked.action === 'return') {
      if (!returnPreview?.lines.length) {
        setError('Masukkan jumlah unit retur yang tersedia untuk sedikitnya satu baris.');
        return;
      }
      input = { ...common, lines: returnPreview.lines };
    }
    if (picked.action === 'payment') {
      const parsed = parseRupiahInput(amount, { maxIntegerDigits: 14 });
      if (!parsed.ok) {
        setError(parsed.message);
        return;
      }
      let sen = 0;
      try {
        if (parsed.value !== null) sen = toMinorUnits(parsed.value);
      } catch {
        setError(errorCopy.MONEY_OVERFLOW);
        return;
      }
      if (sen <= 0 || sen > due) {
        setError('Masukkan nominal pembayaran yang lebih dari nol dan paling banyak sebesar sisa tagihan.');
        return;
      }
      input = { ...common, amount: rupiahFromSen(sen), method: data.get('method'), note: data.get('note') };
    }
    const attempt = { commandKey, version: picked.version, body: JSON.stringify(input) };
    pending.current = attempt;
    void send(attempt, 'submit');
  }

  function afterClose() {
    const succeeded = phase === 'success';
    setPicked(null);
    setDirty(false);
    if (succeeded) router.refresh();
  }

  const activeVersion = version >= committedVersion;
  return <section className="purchase-panel purchase-section" aria-label="Tindakan pembelian">
    <div className="purchase-actions">
      {canEdit && activeVersion && <Link className="purchase-button" href={`${path}/edit`} prefetch={false}>
        {status === 'Received' ? 'Koreksi pembelian' : 'Ubah atau terima barang'}
      </Link>}
      {methods.length > 0 && <button className="purchase-button" type="button" disabled={!activeVersion} onClick={() => open('payment')}>{text.payment.open}</button>}
      {returnLines.some((line) => line.remaining > 0) && <button className="purchase-button" type="button" disabled={!activeVersion} onClick={() => open('return')}>{text.return.open}</button>}
      {canCancel && <button className="purchase-button" type="button" disabled={!activeVersion} onClick={() => open('cancel')}>{text.cancel.open}</button>}
    </div>
    <dialog className="purchase-action-dialog" ref={dialog} aria-labelledby="purchase-detail-action-title"
      onCancel={(event) => { event.preventDefault(); close(); }} onClose={afterClose}>
      {action && <>
        <header className="purchase-action-header">
          <h2 id="purchase-detail-action-title">{text[action].open}</h2>
          {!unresolved && phase !== 'success' && <button className="purchase-button" type="button" onClick={close}>Tutup</button>}
        </header>
        {phase === 'success' ? <div className="purchase-action-body">
          <div ref={feedback} tabIndex={-1} role="status">{text[action].success}</div>
          <div><button className="purchase-button purchase-button-primary" type="button" onClick={close}>Muat rincian terbaru</button></div>
        </div> : <>
          {(error || unresolved) && <div className="purchase-action-feedback purchase-notice" ref={feedback} tabIndex={-1} role={error ? 'alert' : 'status'}>
            {error || (phase === 'unknown' ? 'Hasil belum terkonfirmasi. Periksa status permintaan yang sama sebelum melanjutkan.'
              : phase === 'checking' ? 'Memeriksa hasil penyimpanan…' : 'Menyimpan transaksi…')}
            {phase === 'unknown' && <div className="purchase-actions">
              <button type="button" className="purchase-button" onClick={() => pending.current && void send(pending.current, 'lookup')}>Periksa hasil</button>
              {replayAvailable && <button type="button" className="purchase-button" onClick={() => pending.current && void send(pending.current, 'submit', true)}>Kirim ulang permintaan yang sama</button>}
            </div>}
            {phase === 'stale' && <Link href={path} className="purchase-document" target="_blank" rel="noopener">
              Buka rincian terbaru di tab baru
            </Link>}
          </div>}
          <form onSubmit={submit} onInput={() => setDirty(true)}>
            <fieldset className="purchase-action-body" disabled={phase !== 'form'}>
              {action === 'payment' && <div className="purchase-action-fields">
                <p className="purchase-action-wide">Sisa tagihan <strong>{money(due)}</strong></p>
                <label className="purchase-field">Nominal (Rp)
                  <input name="amount" inputMode="decimal" placeholder="Contoh 125.000,50" value={amount}
                    onChange={(event) => setAmount(event.target.value)} maxLength={24} required />
                </label>
                <div className="purchase-field">
                  <label htmlFor="purchase-payment-method">Metode pembayaran</label>
                  <select id="purchase-payment-method" name="method" defaultValue="" required>
                    <option value="" disabled>Pilih metode</option>
                    {methods.map((method) => <option key={method} value={method}>{method}</option>)}
                  </select>
                </div>
                <label className="purchase-field purchase-action-wide">Catatan pembayaran
                  <textarea name="note" rows={2} maxLength={2000} />
                </label>
              </div>}
              {action === 'return' && <>
                <div className="purchase-return-options" aria-label="Produk dari pembelian asal">
                  {returnLines.map((line) => <div className="purchase-return-option" key={line.id}>
                    <div>
                      <strong>{line.name}</strong>
                      <p>{line.code && `${line.code} · `}Baris #{line.id} · {money(line.unitPriceSen)}/unit</p>
                      <p id={`purchase-return-stock-${line.id}`}>Dibeli {number.format(line.purchased)} · Sudah diretur {number.format(line.returned)} · Sisa {number.format(line.remaining)}</p>
                    </div>
                    <label className="purchase-field">Unit retur
                      <input name={`quantity-${line.id}`} inputMode="numeric" pattern="[0-9]*" maxLength={10}
                        aria-label={`Unit retur ${line.name}, baris ${line.id}`}
                        aria-describedby={`purchase-return-stock-${line.id}`} disabled={line.remaining === 0}
                        value={quantities[line.id] ?? ''} onChange={(event) => {
                          const value = event.target.value;
                          setQuantities((current) => ({ ...current, [line.id]: value }));
                        }} />
                    </label>
                  </div>)}
                </div>
                <p aria-live="polite">
                  {returnPreview ? <>Perkiraan retur <strong>{money(returnPreview.totalSen)}</strong> · Stok berkurang {number.format(returnPreview.baseQuantity)} unit</>
                    : 'Periksa kembali jumlah unit yang dimasukkan.'}
                </p>
                {returnPreview && returnPreview.totalSen > 0 && <p>{balanceAfter(totalSen - returnPreview.totalSen, paidSen)}</p>}
              </>}
              {action === 'cancel' && <div className="purchase-notice">
                {status === 'Received' ? <>
                  <p>Stok akan berkurang {remainingUnits === null ? 'sejumlah unit pembelian' : `${number.format(remainingUnits)} unit`}. Nilai yang dibalik {money(totalSen)}.</p>
                  <p>{balanceAfter(0, paidSen)}</p>
                  <p>Stok dan riwayat transaksi diperiksa saat pembatalan disimpan.</p>
                </> : <p>Dokumen senilai {money(totalSen)} akan dibatalkan. Stok belum diposting.</p>}
              </div>}
              <div className="purchase-action-fields">
                <label className="purchase-field">Tanggal {action === 'payment' ? 'pembayaran' : action === 'return' ? 'retur' : 'pembatalan'}
                  <input type="date" name="date" min={action === 'payment' ? '2025-01-01' : purchaseDate} max={today} defaultValue={today} required />
                </label>
                <label className="purchase-field purchase-action-wide">Alasan
                  <textarea name="reason" rows={2} maxLength={2000} required />
                </label>
              </div>
              <div className="purchase-actions">
                <button type="submit" className="purchase-button purchase-button-primary">{text[action].submit}</button>
              </div>
            </fieldset>
          </form>
        </>}
      </>}
    </dialog>
  </section>;
}
