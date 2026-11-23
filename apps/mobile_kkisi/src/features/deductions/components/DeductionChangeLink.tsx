import Link from 'next/link';

export function DeductionChangeLink({ fromSavings = false }: { fromSavings?: boolean }) {
  return <Link className="primary" href={fromSavings ? '/potongan/ajukan?asal=simpanan' : '/potongan/ajukan'}>Ajukan perubahan potongan</Link>;
}
