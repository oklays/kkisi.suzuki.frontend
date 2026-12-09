import { PrismaClient } from '@prisma/client';
import { isProduction } from './deployment-guard.ts';

export function validatePurchaseWriteConfig(env: Record<string, string | undefined> = process.env): string {
  try {
    if (isProduction(env) || env.PURCHASE_STAGING_WRITES !== '1' || env.PURCHASE_WRITE_DATABASE !== 'kkisi_purchase_staging') {
      throw new Error();
    }
    const write = new URL(env.DATABASE_URL_PURCHASE_WRITE ?? '');
    const read = new URL(env.DATABASE_URL ?? '');
    const user = decodeURIComponent(write.username);
    const otherWriters = [env.DATABASE_URL_WRITE, env.DATABASE_URL_REGISTER_WRITE, env.DATABASE_URL_INVENTORY_WRITE];
    if (write.protocol !== 'mysql:' || read.protocol !== 'mysql:' || write.hostname !== '127.0.0.1' ||
      write.host !== read.host || write.pathname !== '/kkisi_purchase_staging' || write.pathname !== read.pathname ||
      !user || user.toLowerCase() === 'root' || !write.password || user === decodeURIComponent(read.username) ||
      otherWriters.some((dsn) => dsn && decodeURIComponent(new URL(dsn).username) === user)) {
      throw new Error();
    }
    return write.href;
  } catch {
    throw new Error('WRITE_NOT_CONFIGURED');
  }
}

const holder = globalThis as typeof globalThis & { kkisiPurchaseWrite?: PrismaClient };

export function purchaseWritePrisma(): PrismaClient {
  const url = validatePurchaseWriteConfig();
  return holder.kkisiPurchaseWrite ??= new PrismaClient({ datasources: { db: { url } } });
}
