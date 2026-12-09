'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  calculatePurchase, MAX_PURCHASE_LINES, MAX_PURCHASE_QUANTITY, parseSavePurchase, PURCHASE_BASELINE_POLICY_V1, purchaseLineIdentity,
  type PurchaseCommandResult, type PurchaseDiscount, type PurchaseLineInput, type PurchaseStatus, type PurchaseTerms, type SavePurchase,
} from '@koperasi/domain/purchase';
import { parseRupiahInput, rupiahFromSen, rupiahInputText } from '@koperasi/domain/money/rupiah';
import type { PurchaseProduct, PurchaseSupplier } from '@koperasi/application/purchase/history';
import { BEFORE_BRANCH_CHANGE, BRANCH_CHANGED } from '@/features/pos/session-events';
import { purchaseMoney, purchaseNumber } from './PurchaseDisplay';
import { PurchaseLookupField } from './PurchaseLookupField';

type DiscountKind = PurchaseDiscount['kind'];
type DraftLine = {
  id: string; product: PurchaseProduct; quantity: string; unit: 'base' | 'pack'; price: string; expiry: string;
  discountKind: DiscountKind; discount: string;
};
type Adjustments = { discountKind: DiscountKind; discount: string; charges: string };
const NO_ADJUSTMENTS: Adjustments = { discountKind: 'fixed', discount: '', charges: '' };
type ErrorState = { message: string; field?: string };
type Command = { operation: 'create'; input: SavePurchase };
const knownFailure: Record<string, string> = {
  FORBIDDEN: 'Akun Anda tidak memiliki izin untuk menyimpan pembelian ini.',
  CSRF: 'Sesi penyimpanan perlu diperbarui. Muat ulang halaman setelah mencatat isian.',
  UNAUTHENTICATED: 'Sesi telah berakhir. Masuk kembali sebelum menyimpan.',
  INVALID_INPUT: 'Periksa kembali isian pembelian dan produk.',
  INVALID_QUANTITY: 'Kuantitas harus berupa jumlah utuh yang lebih dari nol.',
  QUANTITY_OVERFLOW: 'Kuantitas melebihi batas yang dapat disimpan.',
  MONEY_OVERFLOW: 'Nilai pembelian melebihi batas yang dapat disimpan.',
  ITEM_LOCKED: 'Produk sedang dikunci oleh stok opname.',
  UNSUPPORTED_POLICY: 'Isian tersebut berada di luar aturan perhitungan pembelian yang aktif.',
  CLOSED_PERIOD: 'Tanggal pembelian berada dalam periode yang sudah dihitung stock opname. Gunakan tanggal setelah periode itu.',
  WRITE_NOT_CONFIGURED: 'Penyimpanan pembelian tidak aktif.',
  WRITER_FENCED: 'Pembelian di cabang ini sedang dikelola aplikasi lama atau dikunci untuk pemindahan. Tidak ada perubahan yang disimpan.',
};

// An empty field means no discount. Percent accepts up to two decimals (10 or 12,5); a fixed amount is Rupiah.
function discountInput(kind: DiscountKind, text: string): PurchaseDiscount {
  const raw = text.trim();
  if (!raw) return { kind: 'fixed', value: '0' };
  if (kind === 'percent') {
    const value = raw.replace(',', '.');
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(value) || Number(value) > 100) throw new Error('INVALID_INPUT');
    return { kind, value };
  }
  const amount = parseRupiahInput(raw, { maxIntegerDigits: 14 });
  if (!amount.ok || amount.value === null) throw new Error('INVALID_INPUT');
  return { kind, value: amount.value };
}

function chargesInput(text: string): string {
  if (!text.trim()) return '0';
  const amount = parseRupiahInput(text, { maxIntegerDigits: 14 });
  if (!amount.ok || amount.value === null) throw new Error('INVALID_INPUT');
  return amount.value;
}

function lineInput(draft: DraftLine): PurchaseLineInput {
  const price = parseRupiahInput(draft.price, { maxIntegerDigits: 14 });
  const packFactor = draft.product.unitsPerPack;
  if (!packFactor || !price.ok || price.value === null || !/^\d+$/.test(draft.quantity)) throw new Error('INVALID_INPUT');
  return {
    clientLineId: draft.id, itemId: draft.product.id, unitsPerPack: packFactor, unitPrice: price.value,
    ...(draft.unit === 'pack' ? { packCount: Number(draft.quantity) } : { quantity: Number(draft.quantity) }),
    discount: discountInput(draft.discountKind, draft.discount), taxId: draft.product.taxId,
    taxType: draft.product.taxType === 'Exclusive' ? 'Exclusive' : 'Inclusive', expiryDate: draft.expiry || null,
  };
}

function sameLine(left: DraftLine, right: DraftLine): boolean {
  try { return purchaseLineIdentity(lineInput(left)) === purchaseLineIdentity(lineInput(right)); }
  catch { return false; }
}

function preview(lines: DraftLine[], adjustments: Adjustments, baseline: boolean) {
  try {
    const taxRatesBps = new Map(lines.flatMap(({ product }) => product.taxRateBps === null ? [] : [[product.taxId, product.taxRateBps]]));
    return calculatePurchase({ lines: lines.map(lineInput), headerDiscount: discountInput(adjustments.discountKind, adjustments.discount),
      headerCharges: { amount: chargesInput(adjustments.charges), taxId: null } },
    { taxRatesBps, ...(baseline ? { fixturePolicy: PURCHASE_BASELINE_POLICY_V1 } : {}) });
  } catch { return null; }
}

/** financialPolicy comes from the server; without it the form keeps to untaxed, undiscounted whole-Rupiah purchases. */
export function PurchaseForm({ csrfToken, sessionScope, currentDate, canReceive, financialPolicy = null }: {
  csrfToken: string; sessionScope: string; currentDate: string; canReceive: boolean; financialPolicy?: 'baseline-v1' | null;
}) {
  const baseline = financialPolicy === 'baseline-v1';
  const router = useRouter();
  const storageKey = `kkisi-purchase-command:${sessionScope}`;
  const [supplier, setSupplier] = useState<PurchaseSupplier>();
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [date, setDate] = useState(currentDate);
  const [reference, setReference] = useState('');
  const [terms, setTerms] = useState<PurchaseTerms>('Cash');
  const [due, setDue] = useState('');
  const [invoice, setInvoice] = useState(false);
  const [note, setNote] = useState('');
  const [adjustments, setAdjustments] = useState<Adjustments>(NO_ADJUSTMENTS);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<ErrorState>();
  const [status, setStatus] = useState<'idle' | 'sending' | 'uncertain' | 'checking' | 'complete'>('idle');
  const [recoveryKey, setRecoveryKey] = useState<string>();
  const [result, setResult] = useState<PurchaseCommandResult>();
  const [merge, setMerge] = useState<{ incoming: DraftLine; prior: DraftLine }>();
  const inFlight = useRef(false);
  const [submitted, setSubmitted] = useState<Command>();
  const errorRef = useRef<HTMLElement>(null);
  const focusQuantity = useRef('');
  const locked = status !== 'idle';
  const dirty = supplier !== undefined || lines.length > 0 || reference !== '' || terms !== 'Cash' || due !== '' ||
    note !== '' || invoice || date !== currentDate || adjustments.discount !== '' || adjustments.charges !== '';
  const totals = preview(lines, adjustments, baseline);

  useEffect(() => {
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      let previous: string | null = null;
      try { previous = sessionStorage.getItem(storageKey); } catch { return; }
      if (previous) {
        setRecoveryKey(previous);
        setStatus('uncertain');
      }
    });
    return () => { mounted = false; };
  }, [storageKey]);

  useEffect(() => {
    if ((!dirty && status === 'idle') || status === 'complete') return;
    let branchChanged = false;
    const guard = (event: BeforeUnloadEvent) => {
      if (branchChanged) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const confirmBranch = (event: Event) => {
      if (status !== 'idle') {
        event.preventDefault();
        setNotice('Selesaikan pemeriksaan hasil penyimpanan sebelum berpindah cabang.');
      } else if (!window.confirm('Pindah cabang dan buang isian pembelian yang belum disimpan?')) event.preventDefault();
    };
    const switched = () => { branchChanged = true; };
    window.addEventListener('beforeunload', guard);
    window.addEventListener(BEFORE_BRANCH_CHANGE, confirmBranch);
    window.addEventListener(BRANCH_CHANGED, switched);
    return () => {
      window.removeEventListener('beforeunload', guard);
      window.removeEventListener(BEFORE_BRANCH_CHANGE, confirmBranch);
      window.removeEventListener(BRANCH_CHANGED, switched);
    };
  }, [dirty, status]);

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);

  useEffect(() => {
    if (!focusQuantity.current) return;
    document.getElementById(`purchase-qty-${focusQuantity.current}`)?.focus();
    focusQuantity.current = '';
  }, [lines]);

  function clearRecovery() {
    try { sessionStorage.removeItem(storageKey); } catch { /* Recovery remains available in this tab. */ }
    setRecoveryKey(undefined);
  }

  function storeRecovery(key: string) {
    try { sessionStorage.setItem(storageKey, key); } catch { /* Recovery remains available in this tab. */ }
    setRecoveryKey(key);
  }

  function added(draft: DraftLine) {
    focusQuantity.current = draft.id;
    setLines((current) => [...current, draft]);
    setNotice(`${draft.product.name} ditambahkan.`);
    setMerge(undefined);
  }

  function addProduct(product: PurchaseProduct, pack: boolean) {
    setNotice('');
    setError(undefined);
    if (!product.unitsPerPack || product.taxRateBps === null || !['Inclusive','Exclusive'].includes(product.taxType)) {
      setError({ message: 'Satuan atau pajak produk belum tersedia. Pilih produk lain.', field: 'purchase-product' });
      return;
    }
    if (product.taxRateBps !== 0 && !baseline) {
      setError({ message: 'Penyimpanan produk berpajak belum tersedia di lingkungan uji.', field: 'purchase-product' });
      return;
    }
    if (lines.length >= MAX_PURCHASE_LINES) {
      setError({ message: 'Jumlah rincian sudah mencapai 200 baris.', field: 'purchase-product' });
      return;
    }
    const draft: DraftLine = { id: crypto.randomUUID(), product, quantity: '1', unit: pack ? 'pack' : 'base',
      price: rupiahInputText(product.costSen === null ? null : rupiahFromSen(product.costSen)), expiry: '', discountKind: 'fixed', discount: '' };
    const prior = lines.find((line) => sameLine(line, draft));
    if (prior) { setMerge({ incoming: draft, prior }); return; }
    added(draft);
  }

  function applyMerge() {
    if (!merge) return;
    const { prior } = merge;
    focusQuantity.current = prior.id;
    setLines((current) => current.map((line) => line.id === prior.id ? { ...line, quantity: String(Number(line.quantity) + 1) } : line));
    setNotice(`Kuantitas ${prior.product.name} ditambah.`);
    setMerge(undefined);
  }

  function update(id: string, changes: Partial<DraftLine>) {
    setLines((current) => current.map((line) => line.id === id ? { ...line, ...changes } : line));
    setMerge(undefined);
  }

  function finish(body: PurchaseCommandResult) {
    clearRecovery();
    setSubmitted(undefined);
    setResult(body);
    setStatus('complete');
    router.refresh();
  }

  async function send(command: Command) {
    if (inFlight.current) return;
    inFlight.current = true;
    setStatus('sending');
    setError(undefined);
    storeRecovery(command.input.commandKey);
    setSubmitted(command);
    try {
      const response = await fetch('/api/purchase/commands', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify(command),
        signal: AbortSignal.timeout(20_000),
      });
      const body = await response.json();
      if (response.ok && body.result) { finish(body.result); return; }
      const code = body.error as string;
      if (code === 'PURCHASE_UNAVAILABLE' || code === 'KEY_CONFLICT' || (!knownFailure[code] && response.status >= 500)) {
        setStatus('uncertain');
        return;
      }
      clearRecovery();
      setSubmitted(undefined);
      setStatus('idle');
      const field = body.field as string | undefined;
      const index = field?.match(/^lines\.(\d+)/)?.[1];
      setError({ message: knownFailure[code] ?? 'Pembelian belum dapat disimpan. Periksa isian dan status barang.',
        field: index !== undefined && lines[Number(index)] ? `purchase-qty-${lines[Number(index)].id}` : undefined });
    } catch {
      setStatus('uncertain');
    } finally {
      inFlight.current = false;
    }
  }

  async function checkRecovery() {
    if (!recoveryKey || inFlight.current) return;
    inFlight.current = true;
    setStatus('checking');
    setNotice('');
    try {
      const response = await fetch(`/api/purchase/commands/${encodeURIComponent(recoveryKey)}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
      if (response.ok) {
        const body = await response.json();
        if (body.result) { finish(body.result); return; }
      }
      setNotice(response.status === 404 ? 'Hasil belum tercatat. Anda dapat memeriksa kembali.' : 'Hasil penyimpanan belum dapat diperiksa.');
      setStatus('uncertain');
    } catch {
      setNotice('Hasil penyimpanan belum dapat diperiksa.');
      setStatus('uncertain');
    } finally {
      inFlight.current = false;
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked || inFlight.current) return;
    const source = (event.nativeEvent as SubmitEvent).submitter;
    const intended = source instanceof HTMLButtonElement ? source.value as PurchaseStatus : 'Ordered';
    if (!supplier) { setError({ message: 'Pilih supplier sebelum menyimpan.', field: 'purchase-supplier' }); return; }
    if (!lines.length) { setError({ message: 'Tambahkan setidaknya satu produk.', field: 'purchase-product' }); return; }
    const lineIndex = lines.findIndex((line) => {
      try { lineInput(line); return false; } catch { return true; }
    });
    if (lineIndex >= 0) {
      setError({ message: 'Periksa kuantitas dan harga pada rincian produk.', field: `purchase-qty-${lines[lineIndex].id}` });
      return;
    }
    if (!totals) {
      setError({ message: baseline ? 'Periksa kuantitas, harga, diskon dan biaya lain.' : 'Periksa kuantitas, harga dan total pembelian dalam Rupiah bulat.', field: 'purchase-product' });
      return;
    }
    const commandKey = crypto.randomUUID();
    let input;
    try {
      input = parseSavePurchase({ commandKey, supplierId: supplier.id, purchaseDate: date, referenceNo: reference,
        status: intended, kind: 'Reguler', terms, dueDate: terms === 'Kredit' ? due || null : null, note,
        supplierTaxInvoice: invoice, lines: lines.map(lineInput), headerDiscount: discountInput(adjustments.discountKind, adjustments.discount),
        headerCharges: { amount: chargesInput(adjustments.charges), taxId: null },
      });
    } catch { setError({ message: 'Tanggal, kuantitas, atau harga pembelian belum valid.' }); return; }
    if (intended === 'Received' && !window.confirm('Terima barang sekarang? Stok dan harga beli produk akan diperbarui setelah penyimpanan berhasil.')) return;
    void send({ operation: 'create', input });
  }

  if (result) return <section className="purchase-panel purchase-section purchase-success" role="status">
    <h2>Pembelian {result.code} tersimpan</h2>
    <p>{result.posting === 'posted' ? 'Stok barang sudah diposting.' : 'Stok barang akan diposting ketika pembelian diterima.'}</p>
    <p>Total tersimpan <strong>{purchaseMoney(result.totalSen)}</strong></p>
    <div className="purchase-actions"><Link className="purchase-button purchase-button-primary" href={`/purchase/${result.purchaseId}`}>Buka rincian</Link></div>
  </section>;

  return <form className="purchase-entry" onSubmit={submit}>
    {error && <section ref={errorRef} id="purchase-form-error" tabIndex={-1} className="purchase-notice" role="alert">
      <strong>{error.message}</strong>
      {error.field && <a href={`#${error.field}`} onClick={() => document.getElementById(error.field ?? '')?.focus()}> Buka isian</a>}
    </section>}
    <fieldset className="purchase-panel purchase-section" disabled={locked}>
      <legend>Informasi pembelian</legend>
      <div className="purchase-entry-fields">
        <label className="purchase-field">Tanggal pembelian<input type="date" required min={`${currentDate.slice(0,7)}-01`} max={currentDate} value={date} onChange={(event) => setDate(event.target.value)} /></label>
        <PurchaseLookupField id="purchase-supplier" type="supplier" label="Cari nama atau kode supplier" disabled={locked} selectedName={supplier?.name}
          invalid={error?.field === 'purchase-supplier'} onSelect={(option) => { setSupplier(option); setError(undefined); }} />
        <label className="purchase-field">Referensi supplier<input value={reference} maxLength={50} onChange={(event) => setReference(event.target.value)} /></label>
        <label className="purchase-field">Termin<select value={terms} onChange={(event) => setTerms(event.target.value as PurchaseTerms)}><option value="Cash">Tunai</option><option value="Kredit">Kredit</option></select></label>
        {terms === 'Kredit' && <label className="purchase-field">Jatuh tempo<input type="date" min={date} required value={due} onChange={(event) => setDue(event.target.value)} /></label>}
        <label className="purchase-check"><input type="checkbox" checked={invoice} onChange={(event) => setInvoice(event.target.checked)} /> Faktur pajak</label>
        <label className="purchase-field purchase-note">Catatan<textarea rows={2} value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} /></label>
      </div>
    </fieldset>
    <fieldset className="purchase-panel purchase-section" disabled={locked}>
      <legend>Rincian produk</legend>
      <PurchaseLookupField id="purchase-product" type="product" label="Cari nama, SKU, kode, atau scan barcode" disabled={locked}
        invalid={error?.field === 'purchase-product'} onSelect={(option, pack) => { if ('match' in option) addProduct(option, pack); }} />
      {merge && <div className="purchase-notice">
        <p>Rincian untuk {merge.incoming.product.name} sudah ada dengan harga dan satuan yang sama.</p>
        <div className="purchase-actions">
          <button type="button" className="purchase-button" onClick={applyMerge}>Tambah ke kuantitas</button>
          <button type="button" className="purchase-button" onClick={() => added(merge.incoming)}>Buat baris terpisah</button>
        </div>
      </div>}
      {lines.length === 0 && <p className="purchase-empty-text">Belum ada produk ditambahkan.</p>}
      {lines.map((draft, index) => <div className={baseline ? "purchase-entry-line purchase-entry-line-discount" : "purchase-entry-line"} key={draft.id}>
        <div className="purchase-line-product">
          <strong>{draft.product.name}</strong>
          <small>{draft.product.code} · Stok saat dipilih {purchaseNumber(draft.product.stock)} · {purchaseNumber(draft.product.unitsPerPack)} unit/pak</small>
        </div>
        <label className="purchase-field" htmlFor={`purchase-qty-${draft.id}`}>Qty
          <input id={`purchase-qty-${draft.id}`} type="number" min={1} max={MAX_PURCHASE_QUANTITY} step={1} required value={draft.quantity}
            aria-invalid={error?.field === `purchase-qty-${draft.id}` || undefined} aria-describedby={error?.field === `purchase-qty-${draft.id}` ? 'purchase-form-error' : undefined}
            onChange={(event) => update(draft.id, { quantity: event.target.value })} />
        </label>
        <label className="purchase-field">Satuan<select value={draft.unit} onChange={(event) => update(draft.id, { unit: event.target.value as DraftLine['unit'] })}>
          <option value="base">Unit dasar</option><option value="pack">Pak</option>
        </select></label>
        <label className="purchase-field">Harga / unit dasar<input inputMode="decimal" required value={draft.price} maxLength={22}
          aria-invalid={!parseRupiahInput(draft.price, { maxIntegerDigits: 14 }).ok || undefined}
          onChange={(event) => update(draft.id, { price: event.target.value })} /></label>
        {baseline && <div className="purchase-field purchase-discount-field">
          <label htmlFor={`purchase-discount-${draft.id}`}>Diskon baris</label>
          <span className="purchase-discount-pair">
            <select aria-label={`Jenis diskon ${draft.product.name}`} value={draft.discountKind}
              onChange={(event) => update(draft.id, { discountKind: event.target.value as DiscountKind })}>
              <option value="fixed">Rp</option><option value="percent">%</option>
            </select>
            <input id={`purchase-discount-${draft.id}`} inputMode="decimal" maxLength={22} value={draft.discount} placeholder="0"
              aria-invalid={(() => { try { discountInput(draft.discountKind, draft.discount); return undefined; } catch { return true; } })()}
              onChange={(event) => update(draft.id, { discount: event.target.value })} />
          </span>
          {draft.product.taxRateBps ? <small>Pajak {purchaseNumber(draft.product.taxRateBps / 100)}% {draft.product.taxType === 'Exclusive' ? 'ditambahkan' : 'termasuk harga'}</small> : null}
        </div>}
        <label className="purchase-field">Kedaluwarsa<input type="date" value={draft.expiry} onChange={(event) => update(draft.id, { expiry: event.target.value })} /></label>
        <div className="purchase-entry-line-end"><span>Subtotal</span><strong>{purchaseMoney(totals?.lines[index]?.totalSen ?? null)}</strong>
          <button type="button" className="purchase-inline-button" aria-label={`Hapus ${draft.product.name}, baris ${index + 1}`}
            onClick={() => { setLines(lines.filter((item) => item.id !== draft.id)); setMerge(undefined); }}>Hapus</button></div>
      </div>)}
    </fieldset>
    {baseline && <fieldset className="purchase-panel purchase-section" disabled={locked}>
      <legend>Diskon dan biaya dokumen</legend>
      <div className="purchase-entry-fields">
        <div className="purchase-field purchase-discount-field">
          <label htmlFor="purchase-header-discount">Diskon dokumen</label>
          <span className="purchase-discount-pair">
            <select aria-label="Jenis diskon dokumen" value={adjustments.discountKind}
              onChange={(event) => setAdjustments({ ...adjustments, discountKind: event.target.value as DiscountKind })}>
              <option value="fixed">Rp</option><option value="percent">%</option>
            </select>
            <input id="purchase-header-discount" inputMode="decimal" maxLength={22} placeholder="0" value={adjustments.discount}
              onChange={(event) => setAdjustments({ ...adjustments, discount: event.target.value })} />
          </span>
          <small>Dihitung dari subtotal setelah diskon baris, sebelum pajak yang ditambahkan.</small>
        </div>
        <label className="purchase-field">Biaya lain (Rp)<input inputMode="decimal" maxLength={22} placeholder="0" value={adjustments.charges}
          onChange={(event) => setAdjustments({ ...adjustments, charges: event.target.value })} /></label>
      </div>
    </fieldset>}
    <section className="purchase-panel purchase-section">
      <h2>Ringkasan</h2>
      <dl className="purchase-metrics purchase-entry-metrics">
        <div><dt>Produk</dt><dd>{purchaseNumber(new Set(lines.map((line) => line.product.id)).size)}</dd></div>
        <div><dt>Unit dasar</dt><dd>{purchaseNumber(totals ? totals.lines.reduce((sum, line) => sum + line.quantity, 0) : null)}</dd></div>
        <div><dt>Perkiraan total</dt><dd>{purchaseMoney(totals?.totalSen ?? null)}</dd></div>
      </dl>
      {baseline && totals && <dl className="purchase-breakdown" aria-label="Rincian perhitungan">
        <div><dt>Harga kotor</dt><dd>{purchaseMoney(totals.grossSen)}</dd></div>
        {totals.lineDiscountSen > 0 && <div><dt>Diskon baris</dt><dd>−{purchaseMoney(totals.lineDiscountSen)}</dd></div>}
        {totals.headerDiscountSen > 0 && <div><dt>Diskon dokumen</dt><dd>−{purchaseMoney(totals.headerDiscountSen)}</dd></div>}
        {totals.taxSen > 0 && <div><dt>Pajak (termasuk dan ditambahkan)</dt><dd>{purchaseMoney(totals.taxSen)}</dd></div>}
        {totals.headerChargeSen > 0 && <div><dt>Biaya lain</dt><dd>{purchaseMoney(totals.headerChargeSen)}</dd></div>}
        {totals.roundingSen > 0 && <div><dt>Pembulatan ke Rupiah</dt><dd>{purchaseMoney(totals.roundingSen)}</dd></div>}
      </dl>}
      <div className="purchase-actions">
        {locked ? <>
          {status === 'uncertain' && <button type="button" className="purchase-button purchase-button-primary" onClick={() => void checkRecovery()}>Periksa hasil penyimpanan</button>}
          {status === 'uncertain' && submitted && <button type="button" className="purchase-button" onClick={() => void send(submitted)}>Ulangi permintaan yang sama</button>}
        </> : <>
          <Link className="purchase-button" href="/purchase" prefetch={false} onNavigate={(event) => {
            if (dirty && !window.confirm('Batalkan pembelian dan buang isian yang belum disimpan?')) event.preventDefault();
          }}>Batal</Link>
          <button type="submit" value="Pending" className="purchase-button">Simpan Tertunda</button>
          <button type="submit" value="Ordered" className="purchase-button">Simpan sebagai Dipesan</button>
          {canReceive && <button type="submit" value="Received" className="purchase-button purchase-button-primary">Simpan &amp; Terima Barang</button>}
        </>}
      </div>
      <p aria-live="polite">{status === 'sending' ? 'Menyimpan pembelian…' : status === 'checking' ? 'Memeriksa hasil penyimpanan…'
        : status === 'uncertain' ? notice || 'Hasil penyimpanan belum diketahui. Periksa hasil sebelum membuat pembelian lain.' : notice}</p>
    </section>
  </form>;
}
