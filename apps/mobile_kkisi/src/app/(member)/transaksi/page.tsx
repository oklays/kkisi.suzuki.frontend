import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { Screen } from '@/components/layout/Screen';
import { PageHeader } from '@/components/layout/PageHeader';
import { Icon } from '@/components/ui/Icon';
import { SheetTrigger, SheetClose } from '@/components/overlay/Sheet';
import { EmptyState, Skeleton, StatusBadge, UnavailableState } from '@/components/feedback/States';
import { Sensitive } from '@/providers/PrivacyProvider';
import { monthLong } from '@/lib/utils/dates';
import { rupiahSen } from '@/lib/utils/money';
import { TransactionFilters } from '@/features/transactions/components/TransactionFilters';
import { CashReceiptItems } from '@/features/transactions/components/CashReceiptItems';
import { applyTxFilter, parseTxFilter, TRANSACTION_LIMITS, txFilterOptions, type TxFilter } from '@/features/transactions/services/transactions';
import { getTransactions } from '@/features/transactions/services/transactions.server';

export const metadata: Metadata = { title: 'Transaksi' };
type Params = Record<string, string | string[] | undefined>;

async function TransactionList({ filter }: { filter: TxFilter }) {
  const reset = <Link className="secondary" href="/transaksi" replace>Reset filter</Link>;
  if (filter.period === null || filter.kind === null || filter.status === null || filter.store === null) {
    return <EmptyState icon="history" title="Filter transaksi tidak valid" action={reset}>Reset filter untuk memilih periode atau kriteria lain.</EmptyState>;
  }
  const r = await getTransactions(filter.period);
  if (r.state !== 'ok') return <UnavailableState what="Riwayat transaksi" compact={false} />;
  const items = applyTxFilter(r.data, filter);
  return (
    <>
      <TransactionFilters options={txFilterOptions(r.data, filter.period)} count={items.length} selectedPeriod={filter.period} />
      {r.data.length === 0 && !Object.values(filter).some(Boolean) ? <EmptyState icon="history" title="Belum ada transaksi" action={<Link className="secondary" href="/belanja">Mulai belanja</Link>}>Pesanan toko dan layanan digitalmu akan tampil di sini.</EmptyState>
        : items.length === 0 ? <EmptyState icon="history" title="Tidak ada transaksi" action={reset}>Tidak ada transaksi yang cocok dengan filter ini. Ubah pilihan atau reset filter.</EmptyState>
          : (
            <ul className="transaction-list" aria-label="Riwayat transaksi">
              {items.map((t) => (
                <li key={t.key}>
                  <SheetTrigger className="transaction" title={t.title} subtitle="Rincian transaksi"
                    label={`Lihat rincian ${[t.title, t.date, t.payment, t.receiptCode, t.status].filter(Boolean).join(', ')}`}
                    content={<>
                      <dl className="dialog-values">
                        <div><dt>Transaksi</dt><dd>{t.title}</dd></div>
                        <div><dt>Tanggal transaksi</dt><dd>{t.date}</dd></div>
                        <div><dt>{t.cashSaleId ? 'Toko' : 'Keterangan'}</dt><dd>{t.reference}</dd></div>
                        {t.receiptCode ? <div><dt>Nomor struk</dt><dd>{t.receiptCode}</dd></div> : null}
                        {t.payment ? <div><dt>Pembayaran</dt><dd>{t.payment}</dd></div> : null}
                        <div><dt>{t.cashSaleId ? 'Total pembelian' : 'Nominal'}</dt><dd><Sensitive>{rupiahSen(t.amountSen)}</Sensitive></dd></div>
                        {t.returnedSen !== undefined ? <div><dt>Nilai retur tercatat</dt><dd><Sensitive>{rupiahSen(t.returnedSen)}</Sensitive></dd></div> : null}
                        <div><dt>Status</dt><dd>{t.status}</dd></div>
                      </dl>
                      {t.cashSaleId ? <CashReceiptItems saleId={t.cashSaleId} /> : null}
                      <SheetClose>Kembali</SheetClose>
                    </>}>
                    <span className={`transaction-icon${t.kind === 'PPOB' ? ' yellow' : ''}`}><Icon name={t.kind === 'PPOB' ? 'bolt' : t.kind === 'Belanja Online' ? 'wifi' : 'store'} /></span>
                    <span className="transaction-main">
                      <span className="transaction-heading"><strong>{t.title}</strong><b><Sensitive>{rupiahSen(t.amountSen)}</Sensitive></b></span>
                      <span className="transaction-reference">{t.reference}{t.payment && t.kind === 'Pesanan Toko' ? ` · ${t.payment}` : ''}</span>
                      <span className="transaction-footer"><span>{t.date}</span><StatusBadge tone={t.tone}>{t.status}</StatusBadge></span>
                    </span>
                  </SheetTrigger>
                </li>
              ))}
            </ul>
          )}
    </>
  );
}

export default async function TransaksiPage({ searchParams }: { searchParams: Promise<Params> }) {
  const filter = parseTxFilter(await searchParams);
  return (
    <Screen name="transaksi" nav>
      <PageHeader title="Transaksi" subtitle="Riwayat" back="/beranda" symbol="history" />
      <main id="main" className="content">
        <div className="intro"><div><h2>Riwayat transaksi</h2><p>Bulan mengikuti tanggal penjualan kasir atau tanggal pembuatan pesanan online yang tercatat.</p></div></div>
        <p className="footnote">{filter.period ? `${monthLong(filter.period)}. ` : ''}Hingga {TRANSACTION_LIMITS.pos} transaksi kasir dan {TRANSACTION_LIMITS.online} pesanan online terbaru dalam periode yang ditampilkan.</p>
        <Suspense fallback={<div aria-busy="true"><Skeleton height={110} /><Skeleton height={300} style={{ marginTop: 16 }} /></div>}><TransactionList filter={filter} /></Suspense>
      </main>
    </Screen>
  );
}
