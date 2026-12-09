import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validatePurchaseWriteConfig } from '../src/infrastructure/db/prisma-purchase-write.ts';

const config = {
  APP_ENV: 'local',
  PURCHASE_STAGING_WRITES: '1',
  PURCHASE_WRITE_DATABASE: 'kkisi_purchase_staging',
  DATABASE_URL: 'mysql://reader:fixture@127.0.0.1:33318/kkisi_purchase_staging',
  DATABASE_URL_PURCHASE_WRITE: 'mysql://writer:fixture@127.0.0.1:33318/kkisi_purchase_staging',
};

test('purchase writes are opt-in and only target a dedicated isolated loopback database', () => {
  assert.equal(validatePurchaseWriteConfig(config), config.DATABASE_URL_PURCHASE_WRITE);
  for (const patch of [
    { PURCHASE_STAGING_WRITES: '0' },
    { APP_ENV: 'production', ALLOW_PRODUCTION_DB_WRITE: 'true' },
    { PURCHASE_WRITE_DATABASE: 'kkisi_staging' },
    { DATABASE_URL_PURCHASE_WRITE: config.DATABASE_URL },
    { DATABASE_URL_PURCHASE_WRITE: config.DATABASE_URL_PURCHASE_WRITE.replace('33318', '33319') },
    { DATABASE_URL_PURCHASE_WRITE: config.DATABASE_URL_PURCHASE_WRITE.replace('127.0.0.1', 'db.example.com') },
  ]) assert.throws(() => validatePurchaseWriteConfig({ ...config, ...patch }), /WRITE_NOT_CONFIGURED/);
});
