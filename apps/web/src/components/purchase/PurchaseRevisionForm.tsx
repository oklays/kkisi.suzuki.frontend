'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { parseSavePurchase, type SavePurchase } from '@koperasi/domain/purchase';
import { BEFORE_BRANCH_CHANGE, BRANCH_CHANGED } from '@/features/pos/session-events';
import type { RevisionDraft } from '@/infrastructure/purchase/revision-draft';

type Intent = 'edit' | 'correct' | 'receive';
type Command = { operation: Intent; purchaseId: number; reason: string; input: SavePurchase };
const actionLabels: Record<Intent, string> = {
  edit: 'Simpan perubahan',
  correct: 'Simpan koreksi',
  receive: 'Terima barang',
};

export function PurchaseRevisionForm({ id, draft, csrfToken, scope }: { id: number; draft: RevisionDraft; csrfToken: string; scope: string }) {
  const router = useRouter();
  const storageKey = `purchase-revision:${scope}:${id}`;
  const initialOperation: Intent = draft.input.status === 'Received' ? 'correct' : 'edit';
  const [quantities, setQuantities] = useState(() => Object.fromEntries(draft.input.lines.map((line) => [line.clientLineId, String(line.quantity)])));
  const [operation, setOperation] = useState<Intent>(initialOperation);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [unknown, setUnknown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const [submitted, setSubmitted] = useState<Command | null>(null);
  const alert = useRef<HTMLParagraphElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) {
        try { setUnknown(sessionStorage.getItem(storageKey)); } catch { /* Browser storage can be restricted. */ }
      }
    });
    return () => { cancelled = true; };
  }, [storageKey]);

  const dirty = Boolean(reason) || operation !== initialOperation ||
    draft.input.lines.some((line) => quantities[line.clientLineId] !== String(line.quantity));
  useEffect(() => {
    const prevent = (event: BeforeUnloadEvent) => { if (dirty && !unknown) event.preventDefault(); };
    const beforeBranch = (event: Event) => {
      if (unknown || active.current || (dirty && !window.confirm('Tinggalkan koreksi dan ganti cabang?'))) event.preventDefault();
    };
    const afterBranch = () => window.removeEventListener('beforeunload', prevent);
    window.addEventListener('beforeunload', prevent);
    window.addEventListener(BEFORE_BRANCH_CHANGE, beforeBranch);
    window.addEventListener(BRANCH_CHANGED, afterBranch);
    return () => {
      window.removeEventListener('beforeunload', prevent);
      window.removeEventListener(BEFORE_BRANCH_CHANGE, beforeBranch);
      window.removeEventListener(BRANCH_CHANGED, afterBranch);
    };
  }, [dirty, unknown]);

  function show(value: string) {
    setMessage(value);
    requestAnimationFrame(() => alert.current?.focus());
  }

  function preserve(key: string | null) {
    setUnknown(key);
    try {
      if (key) sessionStorage.setItem(storageKey, key);
      else sessionStorage.removeItem(storageKey);
    } catch { /* The same command remains available in memory. */ }
  }

  async function send(command: Command) {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    setMessage('');
    setSubmitted(command);
    preserve(command.input.commandKey);
    try {
      const response = await fetch('/api/purchase/commands', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-csrf-token': csrfToken },
        body: JSON.stringify(command), signal: AbortSignal.timeout(35_000),
      });
      if (response.status >= 500) throw new Error();
      const output = await response.json();
      if (response.ok && output.result?.purchaseId === id) {
        preserve(null);
        router.replace(`/purchase/${id}`);
        router.refresh();
      } else {
        if (response.ok) throw new Error();
        preserve(null);
        setSubmitted(null);
        show(output.error === 'VERSION_CONFLICT' ? 'Dokumen sudah berubah. Buka detail untuk membandingkan versi sebelum mengoreksi lagi.'
          : output.error === 'ITEM_LOCKED' ? 'Produk sedang dihitung dalam stock opname. Perubahan belum tersimpan.'
          : output.error === 'WRITER_FENCED' ? 'Pembelian di cabang ini sedang dikelola aplikasi lama atau dikunci untuk pemindahan. Perubahan belum tersimpan.'
            : 'Perubahan ditolak. Periksa kuantitas dan status dokumen.');
      }
    } catch {
      show('Hasil penyimpanan belum diketahui. Periksa status sebelum mencoba lagi.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function recover() {
    if (!unknown || active.current) return;
    active.current = true;
    setBusy(true);
    try {
      const response = await fetch(`/api/purchase/commands/${encodeURIComponent(unknown)}`, { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
      if (!response.ok) {
        show('Hasil belum dapat dikonfirmasi. Gunakan pemeriksaan status atau kirim ulang permintaan yang sama jika tersedia.');
        return;
      }
      const output = await response.json();
      if (output.result?.purchaseId !== id) throw new Error();
      preserve(null);
      router.replace(`/purchase/${id}`);
      router.refresh();
    } catch {
      show('Status belum dapat diperiksa. Muat ulang status setelah koneksi pulih.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (unknown || active.current) return;
    try {
      const input = parseSavePurchase({ ...draft.input, commandKey: crypto.randomUUID(),
        status: operation === 'receive' ? 'Received' : draft.input.status,
        lines: draft.input.lines.map(({ packCount: _packs, ...line }) => {
          void _packs;
          return { ...line, quantity: Number(quantities[line.clientLineId]) };
        }),
      });
      await send({ operation, purchaseId: id, reason, input });
    } catch {
      show('Masukkan jumlah unit yang valid untuk setiap produk.');
    }
  }

  return <form className="purchase-panel purchase-section purchase-revision" onSubmit={submit}>
    <h2>Produk dan jumlah unit</h2>
    <p>{draft.supplier} · Versi {draft.input.expectedVersion}</p>
    {message && <p ref={alert} tabIndex={-1} role="alert" className="purchase-notice">{message}</p>}
    <fieldset className="purchase-revision-fields" disabled={busy || unknown !== null}>
      <div className="purchase-table-scroll" role="region" aria-label="Produk dan jumlah unit" tabIndex={0}>
        <table className="purchase-table">
          <thead><tr><th scope="col">Produk</th><th scope="col" className="purchase-numeric">Jumlah tersimpan</th><th scope="col">Jumlah baru</th><th scope="col" className="purchase-numeric">Selisih</th></tr></thead>
          <tbody>{draft.input.lines.map((line) => {
            const label = draft.labels[line.clientLineId];
            const change = Number(quantities[line.clientLineId]) - Number(line.quantity);
            return <tr key={line.clientLineId}>
              <th scope="row">{label}</th><td className="purchase-numeric">{line.quantity}</td>
              <td><input className="purchase-revision-quantity" aria-label={`Jumlah unit ${label}`} type="number" inputMode="numeric" min={1} max={2147483647} step={1} required
                value={quantities[line.clientLineId]} onChange={(event) => setQuantities({ ...quantities, [line.clientLineId]: event.target.value })} /></td>
              <td className="purchase-numeric">{Number.isSafeInteger(change) ? (change > 0 ? `+${change}` : change) : '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </div>
      <label className="purchase-field">Alasan perubahan<textarea required rows={3} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      {initialOperation === 'edit' && <label className="purchase-field">Tindakan<select value={operation} onChange={(event) => setOperation(event.target.value === 'receive' ? 'receive' : 'edit')}>
        <option value="edit">Simpan tanpa posting stok</option><option value="receive">Terima semua produk</option>
      </select></label>}
      {operation !== 'edit' && <p className="purchase-notice">Konfirmasi ini membukukan {operation === 'receive' ? 'seluruh jumlah penerimaan' : 'selisih jumlah yang ditampilkan'} ke stok cabang.</p>}
      <div className="purchase-actions">
        <button className="purchase-button purchase-button-primary" type="submit">{actionLabels[operation]}</button>
        <Link className="purchase-button" href={`/purchase/${id}`}
          onClick={(event) => { if (dirty && !unknown && !window.confirm('Tinggalkan perubahan yang belum disimpan?')) event.preventDefault(); }}>Kembali ke detail</Link>
      </div>
    </fieldset>
    {unknown && <div className="purchase-related-actions">
      <button type="button" className="purchase-button" disabled={busy} onClick={() => void recover()}>Periksa status</button>
      {submitted && <button type="button" className="purchase-button" disabled={busy} onClick={() => void send(submitted)}>Kirim ulang permintaan yang sama</button>}
    </div>}
    {busy && <p role="status">Memeriksa pembelian…</p>}
  </form>;
}
