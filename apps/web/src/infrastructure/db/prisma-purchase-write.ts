import { PrismaClient } from '@prisma/client';
import { assertProductionDsn, isProduction, productionWritesAllowed } from './deployment-guard.ts';

const OTHER_WRITERS = ['DATABASE_URL_WRITE', 'DATABASE_URL_REGISTER_WRITE', 'DATABASE_URL_INVENTORY_WRITE',
  'DATABASE_URL_PRODUCT_WRITE', 'DATABASE_URL_RETURN_WRITE', 'DATABASE_URL_AUTH'] as const;

function sharesAccount(env: Record<string, string | undefined>, user: string): boolean {
  return OTHER_WRITERS.some((name) => {
    const dsn = env[name];
    return Boolean(dsn) && decodeURIComponent(new URL(dsn!).username) === user;
  });
}

/**
 * Two exclusive modes, both off unless configured explicitly:
 * - local rehearsal: PURCHASE_STAGING_WRITES=1 on the isolated loopback schema kkisi_purchase_staging only;
 * - production release: PURCHASE_WRITES_ENABLED=1 with ALLOW_PRODUCTION_DB_WRITE=true, PURCHASE_WRITE_DATABASE equal to
 *   LEGACY_DB_NAME and the deployment allowlist. PURCHASE_MODULE_ENABLED never enables writes on its own.
 * Either way every command still needs the company's purchase domain to be owned by Next.js in nx_writer_fence.
 */
export function validatePurchaseWriteConfig(env: Record<string, string | undefined> = process.env): string {
  try {
    if (isProduction(env)) {
      if (env.PURCHASE_STAGING_WRITES === '1' || env.PURCHASE_WRITES_ENABLED !== '1' || !productionWritesAllowed(env) ||
        !env.PURCHASE_WRITE_DATABASE || env.PURCHASE_WRITE_DATABASE !== env.LEGACY_DB_NAME) throw new Error();
      const read = assertProductionDsn('legacy', env.DATABASE_URL, env);
      const write = assertProductionDsn('legacy', env.DATABASE_URL_PURCHASE_WRITE, env);
      if (write.user === read.user || sharesAccount(env, write.user)) throw new Error();
      return write.url;
    }
    if (env.PURCHASE_WRITES_ENABLED === '1' || env.PURCHASE_STAGING_WRITES !== '1' || env.PURCHASE_WRITE_DATABASE !== 'kkisi_purchase_staging') {
      throw new Error();
    }
    const write = new URL(env.DATABASE_URL_PURCHASE_WRITE ?? '');
    const read = new URL(env.DATABASE_URL ?? '');
    const user = decodeURIComponent(write.username);
    if (write.protocol !== 'mysql:' || read.protocol !== 'mysql:' || write.hostname !== '127.0.0.1' ||
      write.host !== read.host || write.pathname !== '/kkisi_purchase_staging' || write.pathname !== read.pathname ||
      !user || user.toLowerCase() === 'root' || !write.password || user === decodeURIComponent(read.username) ||
      sharesAccount(env, user)) {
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
