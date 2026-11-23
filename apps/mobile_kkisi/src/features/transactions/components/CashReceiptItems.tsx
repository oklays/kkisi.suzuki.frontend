'use client';

import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/feedback/States';
import { getJson, type ApiResult } from '@/lib/api/client';
import { rupiahSen } from '@/lib/utils/money';
import { Sensitive } from '@/providers/PrivacyProvider';
import type { CashPosReceipt } from '@/server/kosipa/store.reader';

const quantity = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 4 });

export function CashReceiptItems({ saleId }: { saleId: number }) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<ApiResult<CashPosReceipt> | null>(null);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    void getJson<CashPosReceipt>(`/api/transaksi/struk/${saleId}`, controller.signal).then((response) => {
      clearTimeout(timeout);
      if (active) setResult(response);
    });
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [saleId, attempt]);

  return (
    <section className="receipt-items" aria-label="Barang pada struk">
      <h3>Barang pada struk</h3>
      {result === null ? <div role="status"><span className="sr-only">Memuat barang pada struk</span><Skeleton height={50} /></div>
        : !result.ok ? (
          <>
            <p role="status">Rincian barang belum dapat dimuat.</p>
            <button className="secondary" type="button" onClick={() => { setResult(null); retry((n) => n + 1); }}>Coba lagi</button>
          </>
        ) : result.data.items.length === 0 ? <p>Belum ada rincian barang pada struk ini.</p>
          : (
            <>
              <ul className="list-card">
                {result.data.items.map((item, i) => (
                  <li className="history-row" key={i}>
                    <div><strong>{item.label}</strong><small>{quantity.format(item.quantity)} × <Sensitive>{rupiahSen(item.unitPriceSen)}</Sensitive></small></div>
                    <b><Sensitive>{rupiahSen(item.totalSen)}</Sensitive></b>
                  </li>
                ))}
              </ul>
              {result.data.hasMore ? <p>Menampilkan 50 barang pertama dari struk ini.</p> : null}
            </>
          )}
    </section>
  );
}
