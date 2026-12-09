'use client';

import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { PurchaseLookupPage, PurchaseProduct, PurchaseSupplier } from '@koperasi/application/purchase/history';

type Option = PurchaseSupplier | PurchaseProduct;
type SearchResult =
  | { query: string; status: 'ready'; data: PurchaseLookupPage }
  | { query: string; status: 'failed' };

function isProduct(option: Option): option is PurchaseProduct { return 'match' in option; }

function optionDescription(option: Option) {
  if (!isProduct(option)) return option.code;
  const match = option.match === 'pack' ? `Barcode pak · ${option.unitsPerPack ?? '—'} unit/pak`
    : option.match === 'unit' ? 'Barcode satuan'
      : option.match === 'both' ? `Barcode satuan dan pak · ${option.unitsPerPack ?? '—'} unit/pak` : '';
  return [option.code, option.sku, match].filter(Boolean).join(' · ');
}

export function PurchaseLookupField({ id, type, label, disabled, selectedName, onSelect, invalid }: {
  id: string; type: PurchaseLookupPage['type']; label: string; disabled: boolean; selectedName?: string;
  invalid?: boolean; onSelect: (option: Option, pack: boolean) => void;
}) {
  const popupId = useId();
  const descriptionId = useId();
  const input = useRef<HTMLInputElement>(null);
  const queuedExact = useRef<string | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [result, setResult] = useState<SearchResult>();
  const [retry, setRetry] = useState(0);
  const term = query.trim();
  const fresh = term && result?.query === term ? result : null;
  const data = fresh?.status === 'ready' ? fresh.data : null;
  const candidates = data?.items.flatMap((option) => isProduct(option) && option.match === 'both'
    ? [{ option, pack: false }, { option, pack: true }]
    : [{ option, pack: isProduct(option) && option.match === 'pack' }]) ?? [];
  const loading = Boolean(open && term && !fresh);

  const choose = useEffectEvent((option: Option, pack: boolean) => {
    onSelect(option, pack);
    setQuery('');
    setOpen(false);
    setActive(-1);
  });

  useEffect(() => {
    if (!term || !open || disabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ type, q: term });
        const response = await fetch(`/api/purchase/lookups?${params}`, { signal: controller.signal, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data: PurchaseLookupPage = await response.json();
        if (controller.signal.aborted) return;
        const first = data.items[0];
        if (queuedExact.current === term) {
          queuedExact.current = null;
          if (!data.ambiguous && data.items.length === 1 && isProduct(first) && (first.match === 'unit' || first.match === 'pack')) {
            choose(first, first.match === 'pack');
            return;
          }
        }
        setResult({ query: term, status: 'ready', data });
      } catch {
        if (!controller.signal.aborted) {
          queuedExact.current = null;
          setResult({ query: term, status: 'failed' });
        }
      }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [disabled, open, retry, term, type]);

  function select(index: number) {
    const candidate = candidates[index];
    if (!candidate) return;
    onSelect(candidate.option, candidate.pack);
    setQuery('');
    setOpen(false);
    setActive(-1);
  }

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      queuedExact.current = null;
      setOpen(false);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!open) { setOpen(true); return; }
      if (active >= 0) select(active);
      else if (candidates.length === 1 && !data?.ambiguous) select(0);
      else if (type === 'product' && loading) queuedExact.current = term;
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      if (candidates.length > 0) {
        const index = event.key === 'ArrowDown' ? (active + 1) % candidates.length
          : active > 0 ? active - 1 : candidates.length - 1;
        setActive(index);
        document.getElementById(`${popupId}-${index}`)?.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  const shown = open && candidates.length > 0;
  return <div className="purchase-lookup" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) { queuedExact.current = null; setOpen(false); } }}>
    <label className="purchase-field" htmlFor={id}>{label}</label>
    <input id={id} ref={input} role="combobox" type="search" autoComplete="off" spellCheck={false} maxLength={100}
      className="purchase-lookup-input" aria-autocomplete="list" aria-expanded={shown} aria-controls={popupId}
      aria-activedescendant={shown && active >= 0 ? `${popupId}-${active}` : undefined}
      aria-describedby={descriptionId} aria-invalid={invalid || undefined} value={query} disabled={disabled}
      onFocus={() => setOpen(true)} onKeyDown={keyboard}
      onChange={(event) => { queuedExact.current = null; setQuery(event.target.value); setOpen(true); setActive(-1); }} />
    {shown && <ul className="purchase-suggestions" id={popupId} role="listbox" aria-label={label}>
      {candidates.map(({ option, pack }, index) => <li key={`${option.id}:${pack}`} id={`${popupId}-${index}`}
        role="option" aria-selected={index === active} onMouseDown={(event) => event.preventDefault()} onClick={() => { select(index); input.current?.focus(); }}>
        <span>{option.name}{isProduct(option) && option.match === 'both' && (pack ? ' (pak)' : ' (satuan)')}</span>
        <small>{optionDescription(option)}</small>
      </li>)}
    </ul>}
    <div id={descriptionId} className="purchase-lookup-status" aria-live="polite">
      {selectedName && <span>Dipilih: <strong>{selectedName}</strong></span>}
      {loading && <span> Mencari…</span>}
      {open && data?.ambiguous && <span> Pilih produk dan satuan yang sesuai.</span>}
      {open && data?.truncated && <span> Persempit kata kunci untuk melihat hasil lain.</span>}
      {open && data && !data.items.length && <span> Tidak ada hasil.</span>}
      {open && fresh?.status === 'failed' && <span> Pencarian belum dapat dimuat. <button type="button" className="purchase-inline-button" onClick={() => { setResult(undefined); setRetry(retry + 1); }}>Coba lagi</button></span>}
    </div>
  </div>;
}
