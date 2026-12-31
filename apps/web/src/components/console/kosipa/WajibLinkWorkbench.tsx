'use client';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Check, Copy, Download, ListChecks, LoaderCircle, MessageCircle, RotateCcw, Search, SkipForward, X } from 'lucide-react';
import {
  DEFAULT_WAJIB_MESSAGE, EMPTY_FILTER, MESSAGE_MAX, PAGE_SIZES, SKIP_REASON, addBatch, clearSelection, currentMember, isSelected, markCurrent, needsBatch, pageState,
  renderWajibMessage, selectAllFiltered, selectedCount, skipInvalid, startQueue, toggleMember, togglePage, validateTemplate, waMeUrl,
  type QueueMember, type QueueState, type Selection, type WajibLinkFilter, type WhatsAppStatus,
} from '@koperasi/domain/kosipa/wajib-link';
import type { WajibLinkList } from '@koperasi/application/kosipa/wajib-link';
import { WajibBlastPanel } from './WajibBlastPanel';

const API = '/api/kosipa/wajib-link';
const QUEUE_KEY = 'kkisi.wajibLinkQueue.v1';
const WA_LABEL: Record<WhatsAppStatus, string> = { VALID: 'Valid', INVALID: 'Tidak valid', EMPTY: 'Kosong' };
const SHARE_LABEL = { SENT: 'Dikirim', QUEUED: 'Antre', SKIPPED: 'Dilewati', FAILED: 'Gagal' } as const;
const rupiah = (v: string | null) => (v === null ? '—' : `Rp${Number(v).toLocaleString('id-ID', { maximumFractionDigits: 0 })}`);
const when = (iso: string) => new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

async function post<T>(path: string, csrf: string, body: unknown): Promise<T> {
  const r = await fetch(`${API}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, cache: 'no-store', body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'UNAVAILABLE');
  return r.json() as Promise<T>;
}
const message = (code: string) => code === 'FORBIDDEN' ? 'Akun ini tidak memiliki izin untuk tindakan tersebut.' : code === 'CSRF' ? 'Sesi berubah. Muat ulang halaman lalu coba lagi.' : 'Layanan belum dapat dihubungi. Coba lagi beberapa saat lagi.';

export function WajibLinkWorkbench({ link, csrfToken, canList, canExport, gatewayOnly = false, options }: { link: string; csrfToken: string; canList: boolean; canExport: boolean;
  /** The configured gateway sends personal links itself: the wa.me buttons and the shared-link text are not offered beside it. */ gatewayOnly?: boolean; options: { sections: string[]; locations: string[] } | null }) {
  const [template, setTemplate] = useState(DEFAULT_WAJIB_MESSAGE);
  const [live, setLive] = useState('');
  const [copied, setCopied] = useState(false);
  const templateError = validateTemplate(template);
  const text = useMemo(() => renderWajibMessage(template, link), [template, link]);
  const event = useCallback((body: Record<string, unknown>) => { void post('event', csrfToken, body).catch(() => undefined); }, [csrfToken]);

  async function copy() {
    try { await navigator.clipboard.writeText(link); setCopied(true); setLive('Link disalin ke papan klip.'); setTimeout(() => setCopied(false), 2200); event({ event: 'copy' }); }
    catch { setLive('Salin otomatis tidak tersedia. Pilih teks link lalu salin manual.'); }
  }

  return (
    <div className="wl-grid">
      <section className="mform-group wl-link" aria-labelledby="wl-link-title">
        <header><h2 id="wl-link-title">Link pengajuan</h2></header>
        <label className="wl-field"><span>{gatewayOnly ? 'Link umum (anggota harus login)' : 'Link untuk semua anggota'}</span>
          <input readOnly value={link} onFocus={(e) => e.target.select()} aria-describedby="wl-link-help" data-testid="wl-link" /></label>
        <small id="wl-link-help">Membuka halaman Simpanan Wajib di aplikasi S-MART; anggota masuk dengan akunnya sendiri.{gatewayOnly && ' Ini bukan link pribadi yang dikirim lewat WhatsApp di bawah.'}</small>
        <div className="wl-actions">
          <button type="button" className="wl-btn" onClick={() => void copy()} data-done={copied}>{copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}{copied ? 'Tersalin' : 'Salin link'}</button>
          {!gatewayOnly && <a className={`wl-btn wl-btn-wa${templateError ? ' is-disabled' : ''}`} href={templateError ? undefined : waMeUrl(text) ?? undefined} target="_blank" rel="noopener noreferrer"
            aria-disabled={!!templateError} onClick={(e) => { if (templateError) { e.preventDefault(); return; } event({ event: 'share' }); }}><MessageCircle size={15} aria-hidden="true" />Kirim via WhatsApp</a>}
        </div>
        <p className="wl-live" role="status" aria-live="polite">{live}</p>
      </section>

      {!gatewayOnly && <section className="mform-group wl-message" aria-labelledby="wl-msg-title">
        <header><h2 id="wl-msg-title">Pesan WhatsApp</h2>
          <button type="button" className="mform-link" onClick={() => setTemplate(DEFAULT_WAJIB_MESSAGE)} disabled={template === DEFAULT_WAJIB_MESSAGE}><RotateCcw size={14} aria-hidden="true" />Kembalikan bawaan</button></header>
        <label className="wl-field"><span>Teks pesan <em>{'{link}'}</em> diganti dengan link</span>
          <textarea value={template} onChange={(e) => setTemplate(e.target.value)} rows={8} maxLength={MESSAGE_MAX} aria-invalid={!!templateError} aria-describedby="wl-msg-count wl-msg-error" /></label>
        <small id="wl-msg-count">{template.length}/{MESSAGE_MAX} karakter. Jangan menambahkan data pribadi anggota.</small>
        {templateError && <p id="wl-msg-error" className="wl-error" role="alert">{templateError}</p>}
        <h3 className="wl-preview-title">Pratinjau</h3>
        <div className="wl-preview" data-testid="wl-preview">{text}</div>
      </section>}

      {canList && <MemberPanel csrfToken={csrfToken} text={text} templateError={templateError} canExport={canExport} gatewayOnly={gatewayOnly} options={options} template={template} event={event} />}
    </div>
  );
}

type Seen = Map<number, WhatsAppStatus>;
function MemberPanel({ csrfToken, text, template, templateError, canExport, gatewayOnly, options, event }: {
  csrfToken: string; text: string; template: string; templateError: string | null; canExport: boolean; gatewayOnly: boolean; options: { sections: string[]; locations: string[] } | null; event: (b: Record<string, unknown>) => void;
}) {
  const [draft, setDraft] = useState<WajibLinkFilter>(EMPTY_FILTER);
  const [filter, setFilter] = useState<WajibLinkFilter>(EMPTY_FILTER);
  const [page, setPage] = useState(1);
  const [size, setSize] = useState<number>(25);
  const [list, setList] = useState<WajibLinkList | null>(null);
  // Loading is derived: the key of the last answered request differs from the key of the wanted page.
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [selection, setSelection] = useState<Selection>(clearSelection());
  const [filterTotals, setFilterTotals] = useState<{ total: number; valid: number }>({ total: 0, valid: 0 });
  const [seen, setSeen] = useState<Seen>(() => new Map());
  const [queue, setQueue] = useState<QueueState | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [exporting, setExporting] = useState(false);
  const [reload, setReload] = useState(0);
  const header = useRef<HTMLInputElement>(null);

  const key = new URLSearchParams({ page: String(page), size: String(size), ...(filter.q ? { q: filter.q } : {}), ...(filter.section ? { section: filter.section } : {}),
    ...(filter.location ? { location: filter.location } : {}), ...(filter.validOnly ? { validOnly: '1' } : {}), ...(reload ? { r: String(reload) } : {}) }).toString();
  const loading = loadedKey !== key;
  useEffect(() => {
    let current = true;
    fetch(`${API}/members?${key}`, { cache: 'no-store' })
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'UNAVAILABLE'); return r.json() as Promise<WajibLinkList>; })
      .then((data) => {
        if (!current) return;
        setSeen((prev) => { const next = new Map(prev); for (const item of data.items) next.set(item.id, item.whatsapp); return next; });
        setList(data); setError('');
      })
      .catch((e) => { if (current) setError(message((e as Error).message)); })
      .finally(() => { if (current) setLoadedKey(key); });
    return () => { current = false; };
  }, [key]);

  // A queue in progress survives a refresh (sessionStorage, this tab only, no phone numbers stored).
  useEffect(() => {
    let raw: string | null = null;
    try { raw = sessionStorage.getItem(QUEUE_KEY); } catch { /* storage unavailable */ }
    if (!raw) return;
    // Deferred: restoring is an external-store read after hydration, not a render-time update.
    void Promise.resolve().then(() => { try { const q = JSON.parse(raw!) as QueueState; setQueue({ ...q, pending: [], done: false }); } catch { /* ignore a damaged entry */ } });
  }, []);
  useEffect(() => {
    try {
      if (!queue || queue.done) sessionStorage.removeItem(QUEUE_KEY);
      else sessionStorage.setItem(QUEUE_KEY, JSON.stringify({ ...queue, pending: [], cursor: queue.log.at(-1)?.id ?? 0 }));
    } catch { /* storage unavailable */ }
  }, [queue]);

  const pageIds = list?.items.map((i) => i.id) ?? [];
  const state = pageState(selection, pageIds);
  useEffect(() => { if (header.current) header.current.indeterminate = state === 'some'; }, [state]);

  const count = selectedCount(selection, filterTotals.total);
  const valid = selection.mode === 'ids'
    ? selection.ids.filter((id) => seen.get(id) === 'VALID').length
    : Math.max(0, filterTotals.valid - selection.excluded.filter((id) => seen.get(id) === 'VALID').length);
  const summary = `${count.toLocaleString('id-ID')} anggota dipilih, ${valid.toLocaleString('id-ID')} punya nomor WA valid, ${(count - valid).toLocaleString('id-ID')} dilewati (nomor tidak valid)`;

  function apply(e: FormEvent) {
    e.preventDefault(); setPage(1); setFilter({ ...draft });
    // "All results of the filter" is tied to that filter: a different filter starts a fresh selection.
    if (selection.mode === 'filter') { setSelection(clearSelection()); setAnnounce('Filter berubah, pilihan dibatalkan.'); }
  }
  function selectFiltered() { if (!list) return; setSelection(selectAllFiltered(list.filter)); setFilterTotals({ total: list.total, valid: list.validTotal }); setAnnounce(`Semua ${list.total} anggota hasil filter dipilih.`); }

  // ------------------------------------------------------------------------------------------------- queue
  /** Fetches batches until a member with a valid number is at the head of the queue, or the selection is exhausted. */
  const fetchBatch = useCallback(async (q: QueueState): Promise<QueueState> => {
    let next = q;
    do {
      const { members } = await post<{ members: QueueMember[] }>('batch', csrfToken, { selection: next.selection, cursor: next.cursor, limit: 10 });
      const out = skipInvalid(addBatch(next, members));
      for (const m of out.skipped) event({ event: 'skipped', memberId: m.id, reason: m.whatsapp });
      next = out.state;
    } while (next.pending.length === 0 && !next.done);
    return next;
  }, [csrfToken, event]);
  async function begin(sel: Selection, total: number) {
    if (templateError) return;
    setQueueBusy(true);
    try { const q = await fetchBatch(startQueue(sel, total)); setQueue(q); setAnnounce(`Antrian dimulai: ${total} anggota.`); }
    catch (e) { setError(message((e as Error).message)); } finally { setQueueBusy(false); }
  }
  async function advance(outcome: 'SENT' | 'SKIPPED') {
    if (!queue) return;
    const m = currentMember(queue);
    if (!m) return;
    event(outcome === 'SENT' ? { event: 'sent', memberId: m.id } : { event: 'skipped', memberId: m.id, reason: 'ADMIN' });
    let next = markCurrent(queue, outcome);
    const out = skipInvalid(next); next = out.state;
    for (const s of out.skipped) event({ event: 'skipped', memberId: s.id, reason: s.whatsapp });
    setQueue(next);
    setAnnounce(`${outcome === 'SENT' ? 'Terkirim' : 'Dilewati'}: ${m.name}. Progres ${next.position} dari ${next.total}.`);
    if (needsBatch(next)) { setQueueBusy(true); try { setQueue(await fetchBatch(next)); } catch (e) { setError(message((e as Error).message)); } finally { setQueueBusy(false); } }
  }
  async function resume() { if (!queue) return; setQueueBusy(true); try { setQueue(await fetchBatch(queue)); } catch (e) { setError(message((e as Error).message)); } finally { setQueueBusy(false); } }

  async function exportCsv() {
    setExporting(true); setError('');
    try {
      const r = await fetch(`${API}/export`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken }, body: JSON.stringify({ selection, template }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({})) as { error?: string }).error ?? 'UNAVAILABLE');
      const blob = await r.blob(), url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'link-simpanan-wajib.csv'; a.click(); URL.revokeObjectURL(url);
      setAnnounce('File CSV diunduh.');
    } catch (e) { setError(message((e as Error).message)); } finally { setExporting(false); }
  }

  const current = queue ? currentMember(queue) : null;
  const href = current?.phone ? waMeUrl(text, current.phone) : null;
  return (
    <section className="mform-group wl-members" aria-labelledby="wl-members-title">
      <header><h2 id="wl-members-title">Kirim ke anggota</h2>{list && <span className="kosipa-result-count">{list.total.toLocaleString('id-ID')} anggota aktif</span>}</header>
      <form className="wl-filter" onSubmit={apply} role="search" aria-label="Filter anggota">
        <label className="wl-field wl-q"><span>Nama atau NIK</span><input value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} maxLength={60} placeholder="mis. Budi atau NIK" /></label>
        <label className="wl-field"><span>Bagian</span><select value={draft.section} onChange={(e) => setDraft({ ...draft, section: e.target.value })}><option value="">Semua bagian</option>{options?.sections.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="wl-field"><span>Lokasi</span><select value={draft.location} onChange={(e) => setDraft({ ...draft, location: e.target.value })}><option value="">Semua lokasi</option>{options?.locations.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="wl-check"><input type="checkbox" checked={draft.validOnly} onChange={(e) => setDraft({ ...draft, validOnly: e.target.checked })} />Nomor WA valid saja</label>
        <button type="submit" className="wl-btn" disabled={loading}>{loading ? <LoaderCircle size={15} className="wl-spin" aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}Terapkan</button>
      </form>

      <div className="wl-selbar" data-active={count > 0}>
        <p role="status" aria-live="polite" data-testid="wl-summary">{count > 0 ? summary : 'Belum ada anggota dipilih.'}</p>
        <div className="wl-actions">
          {list && list.total > 0 && !(selection.mode === 'filter' && selection.excluded.length === 0) && <button type="button" className="mform-link" onClick={selectFiltered} data-testid="wl-select-filtered"><ListChecks size={14} aria-hidden="true" />Pilih semua hasil filter ({list.total.toLocaleString('id-ID')} anggota)</button>}
          {count > 0 && <button type="button" className="mform-link" onClick={() => { setSelection(clearSelection()); setAnnounce('Pilihan dibatalkan.'); }}><X size={14} aria-hidden="true" />Batalkan pilihan</button>}
          {count > 0 && !gatewayOnly && <button type="button" className="wl-btn wl-btn-wa" disabled={!!templateError || queueBusy || (!!queue && !queue.done)} onClick={() => void begin(selection, count)}><MessageCircle size={15} aria-hidden="true" />Mulai kirim via WhatsApp</button>}
          {count > 0 && canExport && <button type="button" className="wl-btn" disabled={!!templateError || exporting} onClick={() => void exportCsv()}><Download size={15} aria-hidden="true" />{exporting ? 'Menyiapkan…' : 'Ekspor CSV'}</button>}
        </div>
      </div>
      <WajibBlastPanel prominent={gatewayOnly} csrfToken={csrfToken} selection={selection} count={count} template={template} templateError={templateError} onFinished={() => setReload((n) => n + 1)} />
      <p className="wl-live" aria-live="polite">{announce}</p>
      {error && <p className="wl-error" role="alert">{error}</p>}

      {queue && !gatewayOnly && (
        <div className="wl-queue" role="region" aria-labelledby="wl-queue-title">
          <header><h3 id="wl-queue-title">Antrian kirim WhatsApp</h3>
            <span aria-live="polite" data-testid="wl-progress">{Math.min(queue.position, queue.total)}/{queue.total} · {queue.sent} terkirim · {queue.skipped} dilewati</span></header>
          <div className="mform-progress-bar" aria-hidden="true"><span style={{ width: `${queue.total ? Math.min(100, (queue.position / queue.total) * 100) : 100}%` }} /></div>
          {queueBusy ? <p className="mform-muted"><LoaderCircle size={14} className="wl-spin" aria-hidden="true" /> Memuat anggota berikutnya…</p>
            : current ? <div className="wl-current">
                <p><strong>{current.name}</strong> <small>{current.masked}</small></p>
                <div className="wl-actions">
                  <a className="wl-btn wl-btn-wa" href={href ?? undefined} target="_blank" rel="noopener noreferrer" onClick={() => void advance('SENT')} data-testid="wl-send-next"><MessageCircle size={15} aria-hidden="true" />Kirim berikutnya</a>
                  <button type="button" className="wl-btn" onClick={() => void advance('SKIPPED')}><SkipForward size={15} aria-hidden="true" />Lewati</button>
                </div>
                <small>Membuka satu chat WhatsApp. Kirim pesannya di WhatsApp, lalu kembali ke sini untuk anggota berikutnya.</small>
              </div>
            : queue.done ? <p className="mform-muted">Antrian selesai: {queue.sent} terkirim, {queue.skipped} dilewati.</p>
            : <button type="button" className="wl-btn" onClick={() => void resume()}>Lanjutkan antrian</button>}
          {queue.log.some((l) => l.outcome === 'SKIPPED') && <details className="wl-skipped"><summary>Anggota dilewati ({queue.log.filter((l) => l.outcome === 'SKIPPED').length})</summary>
            <ul>{queue.log.filter((l) => l.outcome === 'SKIPPED').slice(-50).map((l) => <li key={l.id}>{l.name}: {l.reason}</li>)}</ul></details>}
          <button type="button" className="mform-link" onClick={() => setQueue(null)}><X size={14} aria-hidden="true" />{queue.done ? 'Tutup antrian' : 'Hentikan antrian'}</button>
        </div>
      )}

      {list && list.items.length === 0 ? <p className="mform-muted">Tidak ada anggota aktif yang cocok dengan filter.</p> : list && (
        <div className="wl-table-wrap">
          <table className="wl-table">
            <caption className="wl-sr">Daftar anggota aktif, halaman {list.page} dari {list.pageCount}</caption>
            <thead><tr>
              <th scope="col" className="wl-cb"><input ref={header} type="checkbox" checked={state === 'all'} aria-checked={state === 'some' ? 'mixed' : state === 'all'} onChange={() => setSelection(togglePage(selection, pageIds))} aria-label="Pilih semua di halaman ini" data-testid="wl-select-page" /></th>
              <th scope="col">Nama</th><th scope="col">NIK</th><th scope="col">Bagian</th><th scope="col">Lokasi</th><th scope="col" className="num">Simpanan Wajib</th><th scope="col">WhatsApp</th><th scope="col">Status kirim</th>{!gatewayOnly && <th scope="col"><span className="wl-sr">Aksi</span></th>}
            </tr></thead>
            <tbody>{list.items.map((m) => (
              <tr key={m.id} data-selected={isSelected(selection, m.id)}>
                <td className="wl-cb"><input type="checkbox" checked={isSelected(selection, m.id)} onChange={() => setSelection(toggleMember(selection, m.id))} aria-label={`Pilih ${m.name}`} /></td>
                <td data-label="Nama"><strong>{m.name}</strong></td>
                <td data-label="NIK">{m.maskedNik}</td>
                <td data-label="Bagian">{m.section ?? '—'}</td>
                <td data-label="Lokasi">{m.location ?? '—'}</td>
                <td data-label="Simpanan Wajib" className="num">{rupiah(m.wajibAmount)}</td>
                <td data-label="WhatsApp"><span className="wl-wa" data-state={m.whatsapp} title={m.whatsapp === 'VALID' ? undefined : SKIP_REASON[m.whatsapp]}>{WA_LABEL[m.whatsapp]}</span>{m.maskedPhone && <small>{m.maskedPhone}</small>}</td>
                <td data-label="Status kirim">{m.lastShare ? <span className="wl-sent" data-state={m.lastShare.outcome}>{SHARE_LABEL[m.lastShare.outcome]} · {when(m.lastShare.at)}</span> : <span className="mform-muted">Belum</span>}</td>
                {!gatewayOnly && <td data-label="Aksi">{m.whatsapp === 'VALID'
                  ? <button type="button" className="mform-link" disabled={!!templateError || queueBusy || (!!queue && !queue.done)} onClick={() => void begin({ mode: 'ids', ids: [m.id] }, 1)}><MessageCircle size={14} aria-hidden="true" />Kirim ke WhatsApp anggota</button>
                  : <small className="wl-reason">{SKIP_REASON[m.whatsapp]}</small>}</td>}
              </tr>))}</tbody>
          </table>
        </div>
      )}
      {list && list.pageCount > 1 && (
        <nav className="wl-pager" aria-label="Halaman daftar anggota">
          <button type="button" className="mform-link" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Sebelumnya</button>
          <span>Halaman {list.page} dari {list.pageCount}</span>
          <button type="button" className="mform-link" disabled={page >= list.pageCount || loading} onClick={() => setPage(page + 1)}>Berikutnya</button>
          <label className="wl-size"><span>Per halaman</span><select value={size} onChange={(e) => { setPage(1); setSize(Number(e.target.value)); }}>{PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        </nav>
      )}
    </section>
  );
}
