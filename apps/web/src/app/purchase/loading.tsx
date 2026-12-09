export default function PurchaseLoading() {
  return <div className="purchase-page" aria-busy="true">
    <p role="status">Memuat pembelian…</p>
    <div className="purchase-panel purchase-skeleton" aria-hidden="true" />
    <div className="purchase-panel purchase-skeleton purchase-skeleton-list" aria-hidden="true" />
  </div>;
}
