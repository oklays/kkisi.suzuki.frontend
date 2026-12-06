import Link from 'next/link';
import { FeedbackState } from '@/components/console/kosipa/KosipaUI';

export default function LoanApplicationNotFound() {
  return <div className="console-page"><FeedbackState kind="empty" title="Pengajuan pinjaman tidak ditemukan">
    <Link href="/console/kosipa/pengajuan-mobile?type=loan">Kembali ke Pengajuan Pinjaman</Link>
  </FeedbackState></div>;
}
