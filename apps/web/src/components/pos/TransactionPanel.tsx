"use client";

import { useEffect, useRef, useState } from "react";
import { Banknote, Check, LoaderCircle, Minus, Percent, Plus, Printer, QrCode, Search, ShoppingBag, Trash2, TriangleAlert, UserRound, X } from "lucide-react";
import type { PosMember, PosProduct, PosSession, CheckoutResult, PreviewCartLine, PreviewPayment } from "@/features/pos/types";
import { formatRupiah, netPriceSen, previewSubtotal, quantityError, MAX_CART_QUANTITY, MAX_CART_LINES } from "./preview";
import { CurrencyInput } from "../money/CurrencyInput";
import { ProductIllustration } from "./ProductCatalog";
import { checkoutBlockingReasons } from "@/features/pos/checkout-state";
import { REGISTER_ERRORS } from "@/features/pos/register-watch";
import { MemberKindPicker } from "./MemberKindPicker";

const errors: Record<string, string> = {
  MEMBER_NOT_FOUND: "Anggota tidak ditemukan. Periksa NIK atau ID card.", MEMBER_AMBIGUOUS: "Identitas anggota ganda. Hubungi pengelola.",
  MEMBER_INACTIVE: "Anggota tidak aktif.", MEMBER_EXPIRED: "Masa kontrak anggota sudah berakhir.", MEMBER_REQUIRED: "Pilih anggota aktif untuk pembayaran Kredit.",
  CREDIT_LIMIT: "Sisa limit anggota tidak mencukupi.", INSUFFICIENT_STOCK: "Stok berubah atau tidak mencukupi. Periksa keranjang.",
  STOCK_OPNAME: "Produk sedang stock opname.", PPOB_UNSUPPORTED: "Produk PPOB belum dapat diproses melalui POS ini.", ITEM_UNAVAILABLE: "Produk tidak tersedia di cabang ini.",
  INSUFFICIENT_PAYMENT: "Uang bayar kurang dari total yang dihitung server.", REGISTER_CLOSED: "Buka sesi kasir sebelum membayar.", REGISTER_STALE: "Tutup sesi kasir hari sebelumnya terlebih dahulu.",
  REGISTER_AMBIGUOUS: "Ada lebih dari satu sesi kasir terbuka. Hubungi pengelola.", WRITE_NOT_CONFIGURED: "Pembayaran belum diaktifkan untuk lingkungan ini.",
  QR_NOT_CONFIGURED: "QR terenkripsi belum dikonfigurasi. Gunakan NIK atau ID card.", INVALID_QR: "QR anggota tidak valid.", QR_EXPIRED: "QR anggota sudah kedaluwarsa. Minta anggota membuka ulang QR di aplikasi.", QR_ALREADY_USED: "QR ini sudah dipindai. Minta anggota menampilkan QR terbaru.", PAYMENT_PRECISION: "Total Kredit mengandung pecahan rupiah yang belum didukung pencatatan pembayaran.",
  IDEMPOTENCY_CONFLICT: "Kunci pembayaran telah digunakan untuk transaksi berbeda.", CSRF: "Muat ulang halaman untuk memperbarui sesi pembayaran.", FORBIDDEN: "Akses POS ditolak.", INVALID_DATE: "Tanggal transaksi tidak valid. Maksimal 7 hari ke belakang dan tidak boleh melewati hari ini.",
  CART_TOO_LARGE: `Keranjang melebihi ${MAX_CART_LINES} jenis produk per transaksi. Pecah menjadi beberapa transaksi.`,
  INVALID_INPUT: "Data keranjang tidak valid. Muat ulang halaman, periksa keranjang, lalu coba lagi.", BAD_REQUEST: "Data permintaan tidak valid. Muat ulang halaman lalu coba lagi.",
  INVALID_AMOUNT: "Nominal transaksi tidak valid. Periksa uang bayar dan jumlah produk.", INVALID_PRICE: "Ada produk dengan harga atau HPP tidak valid di keranjang. Hubungi pengelola untuk memperbaiki data produk.",
  INVOICE_CONFIG: "Kode invoice cabang belum diatur. Hubungi pengelola.", INVOICE_EXHAUSTED: "Nomor invoice bulan ini sudah habis. Hubungi pengelola.",
  INVOICE_CONFLICT: "Nomor invoice bentrok dengan transaksi lain yang sedang dibuat. Tekan Proses Pembayaran sekali lagi.", TOO_MANY_ATTEMPTS: "Terlalu banyak percobaan. Tunggu sebentar lalu coba lagi.",
};
/** Unknown codes still name themselves, so a screenshot from the counter is enough to trace the cause. */
const errorText = (code: unknown) => errors[String(code)] ?? `Permintaan belum dapat diproses${typeof code === "string" && /^[A-Z_]{2,40}$/.test(code) ? ` (kode: ${code})` : ""}. Coba lagi.`;

function printReceipt(saleId: number | string) {
  if (typeof window === "undefined") return;
  const frameId = "pos-receipt-print-frame";
  let frame = document.getElementById(frameId) as HTMLIFrameElement | null;
  if (!frame) {
    frame = document.createElement("iframe");
    frame.id = frameId;
    frame.setAttribute("aria-hidden", "true");
    frame.setAttribute("tabindex", "-1");
    frame.style.position = "fixed";
    frame.style.top = "-9999px";
    frame.style.left = "-9999px";
    frame.style.width = "75mm";
    frame.style.height = "100px";
    frame.style.border = "none";
    frame.style.opacity = "0";
    frame.style.pointerEvents = "none";
    document.body.appendChild(frame);
  }
  frame.src = `/pos/receipt/${saleId}?autoprint=1&t=${Date.now()}`;
}

export function MemberSearch({ member, onMember, disabled }: { member: PosMember | null; onMember: (value: PosMember | null) => void; disabled: boolean }) {
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("nik");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  useEffect(() => { if (disabled) sequence.current++; }, [disabled]);
  useEffect(() => () => { sequence.current++; }, []);
  async function lookup() {
    if (!query.trim() || disabled) return;
    const requestId = ++sequence.current;
    setBusy(true); setMessage(""); onMember(null);
    try {
      const params = new URLSearchParams({ identifier: query.trim(), kind });
      const response = await fetch(`/api/pos/members?${params}`, { cache: "no-store" });
      if (response.status === 401) { window.location.assign("/login"); return; }
      const data = await response.json();
      if (requestId !== sequence.current) return;
      if (!response.ok) { setMessage(errorText(data.error)); return; }
      onMember(data.member);
    } catch { if (requestId === sequence.current) setMessage("Anggota belum dapat diperiksa. Coba lagi."); }
    finally { setBusy(false); }
  }
  function changeQuery(value: string) { sequence.current++; setQuery(value); onMember(null); setMessage(""); setBusy(false); }
  return (
    <section className="pos-member-section" aria-label="Pencarian anggota">
      <label htmlFor="pos-member">Anggota</label>
      <form className="pos-member-search" onSubmit={(event) => { event.preventDefault(); void lookup(); }}>
        <div><Search size={15} aria-hidden="true" /><input id="pos-member" disabled={disabled} value={query} onChange={(event) => changeQuery(event.target.value)} placeholder={kind === "id" ? "Masukkan ID anggota" : kind === "card" ? "Scan ID card anggota" : kind === "qr" ? "Scan QR anggota" : "Masukkan NIK (termasuk nol di depan)"} autoComplete="off" /></div>
        <button type="submit" disabled={disabled || busy || !query.trim()}><UserRound size={15} />{busy ? "Mencari…" : "Pilih"}</button>
      </form>
      <div className="pos-member-hint"><span>Cari dengan</span><MemberKindPicker value={kind} disabled={disabled || busy} onChange={value => { setKind(value); changeQuery(""); }} /></div>
      {member && <div className="pos-member-result" role="status"><div><strong className="pos-member-name">{member.name} · {member.nik}</strong><small>Sisa limit {formatRupiah(member.remainingSen)} · Total limit {formatRupiah(member.limitSen)}</small></div><button disabled={disabled} className="pos-icon-button" aria-label="Lepas anggota" onClick={() => changeQuery("")}><X size={16} /></button></div>}
      {message && <div className="pos-inline-error" role="status"><TriangleAlert size={15} />{message}</div>}
    </section>
  );
}

type QuantityProps = {
  line: PreviewCartLine;
  onChange: (product: PosProduct, delta: 1 | -1) => void;
  onSetQuantity: (product: PosProduct, quantity: number, expectedQuantity: number) => void;
  onScan?: (identifier: string) => void;
  disabled?: boolean;
};

export function QuantityControl({ line, onChange, onSetQuantity, onScan, disabled = false }: QuantityProps) {
  const [draft, setDraft] = useState<{ value: string; quantity: number } | null>(null);
  const [message, setMessage] = useState("");
  const burst = useRef({ value: "", time: 0 });
  const editing = draft?.quantity === line.quantity;
  const errorId = `pos-quantity-error-${line.product.id}`;

  function commit() {
    if (disabled || !draft || !editing) { setDraft(null); return; }
    const quantity = /^\d+$/.test(draft.value) ? Number(draft.value) : NaN;
    const error = quantityError(line.product, quantity);
    setDraft(null);
    if (error) {
      setMessage(error === "stock" ? `Stok hanya ${line.product.stock}.` : "Jumlah harus bilangan bulat 1–9.999.");
      return;
    }
    setMessage("");
    if (quantity !== line.quantity) onSetQuantity(line.product, quantity, draft.quantity);
  }

  return <div className="pos-quantity">
    <button type="button" disabled={disabled} aria-label={`Kurangi ${line.product.name}`} onClick={() => { setDraft(null); setMessage(""); onChange(line.product, -1); }}><Minus size={14} /></button>
    <input type="text" inputMode="numeric" aria-label="Jumlah" aria-invalid={!!message} aria-describedby={message ? errorId : undefined} disabled={disabled}
      value={editing ? draft.value : String(line.quantity)} autoComplete="off" spellCheck={false}
      onFocus={event => { burst.current = { value: "", time: 0 }; event.currentTarget.select(); }}
      onChange={event => { setDraft({ value: event.target.value, quantity: line.quantity }); setMessage(""); }}
      onBlur={() => { commit(); burst.current = { value: "", time: 0 }; }}
      onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter") {
          event.preventDefault(); event.stopPropagation();
          // ponytail: keyboard wedges have no device identity. Long fast bursts are
          // never valid quantities; short codes must use the existing barcode field.
          if (onScan && burst.current.value.length >= 5 && event.timeStamp - burst.current.time < 100) {
            const identifier = burst.current.value;
            setDraft(null); setMessage(""); burst.current = { value: "", time: 0 };
            onScan(identifier);
          } else { burst.current = { value: "", time: 0 }; commit(); }
          event.currentTarget.select();
        } else if (event.key === "Escape") {
          event.preventDefault(); setDraft(null); setMessage(""); burst.current = { value: "", time: 0 };
          event.currentTarget.select();
        } else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          burst.current = { value: event.timeStamp - burst.current.time < 35 ? burst.current.value + event.key : event.key, time: event.timeStamp };
        } else if (event.key !== "Shift") burst.current = { value: "", time: 0 };
      }} />
    <button type="button" disabled={disabled || line.quantity >= Math.min(line.product.stock, MAX_CART_QUANTITY)} aria-label={`Tambah jumlah ${line.product.name}`} onClick={() => { setDraft(null); setMessage(""); onChange(line.product, 1); }}><Plus size={14} /></button>
    {message && <small id={errorId} className="pos-quantity-error" role="status">{message}</small>}
  </div>;
}

export function CartItem({ line, onChange, onSetQuantity, onScan, onRemove, disabled = false }: QuantityProps & { onRemove: (id: string) => void }) {
  const { product, quantity } = line;
  return (
    <li className="pos-cart-item">
      <div className="pos-cart-image"><ProductIllustration product={product} /></div>
      <div className="pos-cart-name"><strong>{product.name}</strong><small>{product.code}</small></div>
      <div className="pos-cart-price"><span>{formatRupiah(netPriceSen(product))} / pcs</span>{product.discountSen > 0 && <small className="pos-cart-discount">Diskon produk {formatRupiah(product.discountSen)} / pcs</small>}</div>
      <QuantityControl line={line} onChange={onChange} onSetQuantity={onSetQuantity} onScan={onScan} disabled={disabled} />
      <strong className="pos-cart-subtotal">{formatRupiah(netPriceSen(product) * quantity)}</strong>
      <button disabled={disabled} className="pos-icon-button pos-remove" aria-label={`Hapus ${product.name}`} onClick={() => onRemove(product.id)}><Trash2 size={16} /></button>
      {quantity >= product.stock && <p className="pos-stock-warning"><TriangleAlert size={13} />Stok tidak mencukupi untuk menambah jumlah.</p>}
    </li>
  );
}

export function EmptyCartState() {
  return <div className="pos-empty-cart"><ShoppingBag size={35} /><strong>Keranjang masih kosong</strong><p>Scan barcode atau pilih produk untuk memulai transaksi.</p></div>;
}

export function PromotionSection() {
  return <div className="pos-promotion"><button disabled><span><Percent size={15} />Diskon / Promo</span><span>Belum tersedia</span></button></div>;
}

export function PriceSummary({ cart }: { cart: PreviewCartLine[] }) {
  const subtotal = previewSubtotal(cart);
  const quantity = cart.reduce((sum, line) => sum + line.quantity, 0);
  return <div className="pos-price-summary"><div><span>Subtotal ({quantity} item)</span><strong>{formatRupiah(subtotal)}</strong></div><div><span>Pajak / penyesuaian</span><span>Rp0</span></div><div className="pos-total"><span>Total Pembayaran<small>Harga setelah diskon produk</small></span><strong>{formatRupiah(subtotal)}</strong></div></div>;
}

const payments = [
  { value: "Cash", label: "Cash", Icon: Banknote },
  { value: "QRIS", label: "QRIS", Icon: QrCode },
  { value: "Kredit", label: "Kredit Anggota", Icon: UserRound },
] as const;

export function PaymentMethodSelector({ selected, onSelect, disabled = false }: { selected: PreviewPayment; onSelect: (value: PreviewPayment) => void; disabled?: boolean }) {
  return <fieldset className="pos-payment" disabled={disabled}><legend>Metode Pembayaran</legend><div>{payments.map(({ value, label, Icon }) => <button type="button" key={value} aria-pressed={selected === value} disabled={disabled} className={selected === value ? "is-selected" : ""} onClick={() => onSelect(value)}><Icon size={18} /><span>{label}</span></button>)}</div></fieldset>;
}

export function CheckoutButton({ processing, disabled, retry, onClick }: { processing: boolean; disabled: boolean; retry: boolean; onClick: () => void }) {
  return <button className="pos-checkout" onClick={onClick} disabled={disabled} aria-busy={processing}>{processing ? <LoaderCircle className="pos-spinner" size={18} /> : <ShoppingBag size={18} />}<span>{processing ? "Memproses pembayaran…" : retry ? "Periksa / Ulangi Pembayaran" : "Proses Pembayaran"}</span></button>;
}

type PendingCheckout = { items: { itemId: number; quantity: number }[]; memberId: number | null; paymentType: PreviewPayment; paidAmount: string; idempotencyKey: string; saleDate?: string };

export function TransactionPanel({ cart, session, storageKey, onLockChange, onClear, registerChanged = false, onRegisterError }: { cart: PreviewCartLine[]; session: PosSession; storageKey: string; onLockChange: (locked: boolean) => void; onClear: () => void; registerChanged?: boolean; onRegisterError?: () => void }) {
  const [payment, setPayment] = useState<PreviewPayment>("Cash");
  const [member, setMember] = useState<PosMember | null>(null);
  const [memberSearchKey, setMemberSearchKey] = useState(0);
  const [paidAmount, setPaidAmount] = useState("");
  const [processing, setProcessing] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [confirmQris, setConfirmQris] = useState(false);
  const [message, setMessage] = useState("");
  const [receipt, setReceipt] = useState<CheckoutResult | null>(null);
  const pending = useRef<PendingCheckout | null>(null);
  const sending = useRef(false);
  const [hydrated, setHydrated] = useState(false);
  const [today, setToday] = useState("");
  const [backdate, setBackdate] = useState(false);
  const [saleDate, setSaleDate] = useState("");
  const oldest = today ? new Date(Date.parse(`${today}T00:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10) : "";
  const backdateInvalid = backdate && !(/^\d{4}-\d{2}-\d{2}$/.test(saleDate) && saleDate >= oldest && saleDate <= today);
  const total = previewSubtotal(cart);
  const paidSen = /^\d{1,10}$/.test(paidAmount) ? Number(paidAmount) * 100 : 0;
  const locked = processing || uncertain;
  const blockers = checkoutBlockingReasons({ session, payment, itemCount: cart.length, totalSen: total, paidSen, remainingSen: member?.remainingSen ?? null, registerChanged });
  const ready = blockers.length === 0 && !backdateInvalid;
  const pendingKey = `kkisi-payment:${session.userId}:${session.companyId}`;
  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        const saved = JSON.parse(localStorage.getItem(pendingKey) ?? "null");
        if (saved?.idempotencyKey && Array.isArray(saved.items)) { pending.current = saved; setUncertain(true); onLockChange(true); setMessage("Pembayaran sebelumnya belum terkonfirmasi. Periksa dengan tombol ulangi sebelum membuat transaksi baru."); }
      } catch { /* Empty or unavailable storage. */ }
      // Asia/Bangkok business date, matching the server.
      setToday(new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10));
      setHydrated(true);
    });
    return () => { active = false; };
  }, [pendingKey, onLockChange]);

  async function submit() {
    if (sending.current || (!pending.current && !ready)) return;
    sending.current = true; setProcessing(true); onLockChange(true); setMessage(""); setReceipt(null);
    const body = pending.current ?? { items: cart.map((line) => ({ itemId: Number(line.product.id), quantity: line.quantity })), memberId: member?.id ?? null, paymentType: payment, paidAmount, idempotencyKey: crypto.randomUUID(), ...(backdate && saleDate !== today ? { saleDate } : {}) };
    pending.current = body;
    // Persist BEFORE sending. If storage cannot preserve a retry key, fail before a payment can be committed.
    try { localStorage.setItem(pendingKey, JSON.stringify(body)); }
    catch { pending.current = null; sending.current = false; setProcessing(false); onLockChange(false); setMessage("Penyimpanan browser diperlukan untuk mengamankan percobaan ulang pembayaran."); return; }
    try {
      const response = await fetch("/api/pos/checkout", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrfToken }, body: JSON.stringify(body), cache: "no-store" });
      if (response.status >= 500) throw new Error("unknown outcome");
      // Auth/CSRF rejection does not inspect the earlier commit; keep its key until reconciliation.
      if (response.status === 401) { setUncertain(true); onLockChange(true); window.location.assign("/login"); return; }
      const data = await response.json();
      if (response.status === 403) { setUncertain(true); onLockChange(true); setMessage(errorText(data.error)); return; }
      if (!response.ok) {
        localStorage.removeItem(pendingKey); pending.current = null; setUncertain(false); onLockChange(false);
        if (REGISTER_ERRORS.has(data.error)) onRegisterError?.();
        setMessage(errorText(data.error)); return;
      }
      localStorage.removeItem(pendingKey); localStorage.removeItem(storageKey); pending.current = null;
      setUncertain(false); onLockChange(false); onClear(); setMember(null); setMemberSearchKey((key) => key + 1); setPaidAmount(""); setPayment("Cash"); setBackdate(false); setSaleDate(""); setReceipt(data.receipt);
      printReceipt(data.receipt.saleId);
    } catch {
      setUncertain(true); onLockChange(true); setMessage("Hasil pembayaran belum terkonfirmasi. Ulangi pemeriksaan dengan kunci yang sama; jangan membuat pembayaran baru.");
    } finally { sending.current = false; setProcessing(false); }
  }
  return (
    <aside className="pos-transaction" aria-label="Pembayaran transaksi">
      <header><h2><Banknote size={18} />Pembayaran Transaksi</h2></header>
      <div className="pos-transaction-scroll">
        <MemberSearch key={memberSearchKey} member={member} onMember={(value) => { setMember(value); setPayment(value ? "Kredit" : "Cash"); }} disabled={locked} />
        <PromotionSection />
        <section className="pos-date-section" aria-label="Tanggal transaksi">
          <label htmlFor="pos-sale-date">Tanggal Transaksi</label>
          <input id="pos-sale-date" type="date" value={backdate ? saleDate : today} min={oldest} max={today} disabled={!backdate || locked} onChange={(event) => setSaleDate(event.target.value)} aria-invalid={backdateInvalid} />
          <label className="pos-backdate-toggle"><input type="checkbox" checked={backdate} disabled={locked || !today} onChange={(event) => { setBackdate(event.target.checked); setSaleDate(today); }} />Lakukan Transaksi Backdate</label>
          {backdate && <p className="pos-backdate-warning" role="status"><TriangleAlert size={13} />Transaksi akan dicatat pada tanggal {saleDate || "—"}, bukan hari ini (maks. 7 hari ke belakang). Limit kredit dihitung pada bulan tanggal tersebut.</p>}
        </section>
      </div>
      <div className="pos-transaction-bottom">
        <PriceSummary cart={cart} /><PaymentMethodSelector selected={payment} onSelect={setPayment} disabled={locked} />
        {payment === "Cash" && <div className="pos-cash-payment"><label htmlFor="pos-paid">Uang bayar</label><CurrencyInput id="pos-paid" value={paidAmount} onValueChange={setPaidAmount} allowDecimals={false} maxIntegerDigits={10} disabled={locked} placeholder="0" /><span className="pos-change">Kembalian <strong>{formatRupiah(Math.max(0, paidSen - total))}</strong></span></div>}
        {payment === "QRIS" && <div className="pos-qris-banner"><div className="pos-qris-banner-head"><QrCode size={16} /><span>Instruksi QRIS Statis</span></div><p>Pelanggan scan kode QRIS toko. Pastikan notifikasi dana masuk telah terverifikasi sebelum memproses transaksi.</p></div>}
        {payment === "Kredit" && <p className="pos-checkout-note pos-remaining-after">{member ? `Sisa setelah belanja: ${formatRupiah(member.remainingSen - total)}` : "Pilih anggota aktif terlebih dahulu."}</p>}
        {!uncertain && backdateInvalid && <p className="pos-checkout-note">Pilih tanggal transaksi yang valid.</p>}
        {!uncertain && blockers.map((reason) => <p className="pos-checkout-note" key={reason}>{reason}</p>)}
        <CheckoutButton processing={processing} disabled={!hydrated || processing || (!uncertain && !ready)} retry={uncertain} onClick={() => { if (payment === "QRIS" && !uncertain) setConfirmQris(true); else void submit(); }} />
        {message && <p className="pos-inline-error" role="alert">{message}</p>}
        {receipt && (
          <div className="pos-receipt" role="status">
            <strong>Transaksi tersimpan · {receipt.salesCode}</strong>
            <span>Total {formatRupiah(receipt.grandTotalSen)} · {receipt.paymentType}</span>
            {receipt.paymentType === "Cash" && <span>Bayar {formatRupiah(receipt.paidSen)} · Kembalian {formatRupiah(receipt.changeSen)}</span>}
            {receipt.paymentType === "QRIS" && <span>Status: Lunas (QRIS Non-Tunai)</span>}
            <div className="pos-receipt-actions">
              <button type="button" className="pos-reprint-btn" onClick={() => printReceipt(receipt.saleId)}>
                <Printer size={13} aria-hidden="true" />
                <span>Cetak Ulang Struk</span>
              </button>
              <a href={`/pos/receipt/${receipt.saleId}`} target="_blank" rel="noopener noreferrer">
                Lihat / Cetak struk
              </a>
            </div>
          </div>
        )}
      </div>
      {confirmQris && (
        <div className="pos-qris-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="qris-confirm-title">
          <div className="pos-qris-dialog">
            <header className="pos-qris-dialog-header">
              <span className="pos-qris-dialog-icon"><QrCode size={28} /></span>
              <div>
                <h3 id="qris-confirm-title">Konfirmasi Pembayaran QRIS</h3>
                <p>Pastikan pembayaran non-tunai telah diverifikasi.</p>
              </div>
            </header>
            <div>
              <div className="pos-qris-dialog-total">
                <span>Total Tagihan</span>
                <strong>{formatRupiah(total)}</strong>
              </div>
              <ul className="pos-qris-checklist">
                <li><Check size={16} /> Nama merchant pada bukti sesuai toko</li>
                <li><Check size={16} /> Nominal sesuai total tagihan ({formatRupiah(total)})</li>
                <li><Check size={16} /> Notifikasi dana masuk berhasil di perangkat toko</li>
              </ul>
            </div>
            <footer className="pos-qris-dialog-actions">
              <button type="button" className="pos-qris-dialog-cancel" onClick={() => setConfirmQris(false)} disabled={processing}>Kembali</button>
              <button type="button" className="pos-qris-dialog-confirm" onClick={() => { setConfirmQris(false); void submit(); }} disabled={processing} autoFocus>Sudah Terverifikasi — Proses</button>
            </footer>
          </div>
        </div>
      )}
    </aside>
  );
}
