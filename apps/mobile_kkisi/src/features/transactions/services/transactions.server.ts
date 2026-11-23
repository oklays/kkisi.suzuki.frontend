import 'server-only';
import { cache } from 'react';
import { requireMember } from '../../../lib/auth/session.server.ts';
import { attempt } from '../../../lib/errors/service-errors.ts';
import { readerDb } from '../../../server/container.ts';
import { readOrders, readTransactionSales } from '../../../server/kosipa/store.reader.ts';
import { buildTransactions, transactionPeriodWindow, TRANSACTION_LIMITS } from './transactions.ts';

export const getTransactions = cache(async (period: string) => {
  const m = await requireMember();
  return attempt(async () => {
    const window = period ? transactionPeriodWindow(period) : undefined;
    const db = readerDb();
    const [sales, orders] = await Promise.all([
      readTransactionSales(db, m, { ...window, limit: TRANSACTION_LIMITS.pos }),
      readOrders(db, m.nikKeys, TRANSACTION_LIMITS.online, window),
    ]);
    return buildTransactions(sales, orders);
  });
});
