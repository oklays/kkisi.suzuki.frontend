import 'server-only';
import { cache } from 'react';
import { requireMember } from '../../../lib/auth/session.server.ts';
import { attempt } from '../../../lib/errors/service-errors.ts';
import { businessMonth } from '../../../lib/utils/dates.ts';
import { readerDb } from '../../../server/container.ts';
import { readCreditUsage, readPpobUsage, readSales } from '../../../server/kosipa/store.reader.ts';
import { getProfileRow } from '../../member/services/member.server.ts';
import { buildPpobCredit, buildPurchases, buildStoreCredit } from './store-credit.ts';

export const MONTH_CREDIT_PURCHASE_LIMIT = 50;
const getCreditMonth = cache(() => {
  const now = new Date();
  return { now, month: businessMonth(now) };
});

export const getStoreCredit = cache(async () => attempt(async () => {
  await requireMember();
  const { now, month } = getCreditMonth();
  const profile = await getProfileRow();
  // The POS rule matches nik_kar exactly with the member record's NIK (kosipa-member.repository.ts storeCredit).
  const usage = await readCreditUsage(readerDb(), profile.nik, month.start, month.endExclusive);
  return { month: month.key, credit: buildStoreCredit(profile, usage, now) };
}));

export const getMonthCreditPurchases = cache(async () => {
  await requireMember();
  return attempt(async () => {
    const { month } = getCreditMonth();
    const profile = await getProfileRow();
    const rows = await readSales(readerDb(), [profile.nik], { from: month.start, toExclusive: month.endExclusive, kreditOnly: true, limit: MONTH_CREDIT_PURCHASE_LIMIT });
    return { month: month.key, purchases: buildPurchases(rows) };
  });
});

export const getPpobCredit = cache(async () => {
  await requireMember();
  return attempt(async () => {
    const { month } = getCreditMonth();
    const [profile, store] = await Promise.all([getProfileRow(), getStoreCredit()]);
    if (store.state !== 'ok') throw new Error('store credit unavailable');
    const used = await readPpobUsage(readerDb(), profile.nik, month.start, month.endExclusive);
    return { month: month.key, credit: buildPpobCredit(profile, used, store.data.credit.eligible) };
  });
});
