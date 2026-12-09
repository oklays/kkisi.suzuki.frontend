'use client';

export default function PurchaseError({ reset }: { reset: () => void }) {
  return <section className="purchase-panel purchase-message" role="alert">
    <h2>Pembelian belum dapat dimuat</h2>
    <button className="purchase-button" type="button" onClick={reset}>Coba lagi</button>
  </section>;
}
