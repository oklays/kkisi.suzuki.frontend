import {loadStagingConfig} from '@/infrastructure/public-savings/security';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { publicSavingsPageEnabled, publicSavingsProductionEnabled } from '@/features/public-savings/flags';
import PublicSavings from '@/components/public-savings/PublicSavings';
import '@/components/public-savings/public-savings.css';

export const metadata: Metadata = { title: 'Pengajuan Simpanan | KKISI', robots: {index:false,follow:false}, referrer:'no-referrer' };
export const dynamic = 'force-dynamic';
export default async function PublicSavingsPage() { if (!publicSavingsPageEnabled()) notFound(); if (publicSavingsProductionEnabled()) return <PublicSavings mode="PRODUCTION" />; const config=await loadStagingConfig();return <PublicSavings mode={config.mode} />; }
