import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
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

const dsn = (user, host = 'db.prod.invalid', port = 3306, db = 'n0000000_shop') =>
  `mysql://${user}:pw@${host}:${port}/${db}?connection_limit=2&pool_timeout=10&socket_timeout=30&max_idle_connection_lifetime=15`;
const production = {
  APP_ENV: 'production', APP_ORIGIN: 'https://pos.prod.invalid', AUTH_SECRETS: `k1:${randomBytes(48).toString('base64')}`,
  LEGACY_DB_TRANSPORT: 'direct', LEGACY_DB_HOST: 'db.prod.invalid', LEGACY_DB_PORT: '3306', LEGACY_DB_NAME: 'n0000000_shop',
  LEGACY_DB_TLS: 'disabled-acknowledged', ALLOW_REMOTE_LEGACY_DB: 'true', LEGACY_DB_SERVER_HOSTNAME: 'db.prod.invalid',
  LEGACY_DB_SERVER_PORT: '3306', LEGACY_DB_CONNECTION_BUDGET: '12',
  DATABASE_URL: dsn('n0000000_read'), DATABASE_URL_WRITE: dsn('n0000000_pos'),
  ALLOW_PRODUCTION_DB_WRITE: 'true', PURCHASE_WRITES_ENABLED: '1', PURCHASE_WRITE_DATABASE: 'n0000000_shop',
  DATABASE_URL_PURCHASE_WRITE: dsn('n0000000_purchase'),
};

test('production purchase writes need their own release flag, acknowledgement, target name and dedicated account', () => {
  assert.equal(validatePurchaseWriteConfig(production), production.DATABASE_URL_PURCHASE_WRITE);
  for (const patch of [
    { PURCHASE_WRITES_ENABLED: undefined },
    { PURCHASE_WRITES_ENABLED: 'true' },
    { ALLOW_PRODUCTION_DB_WRITE: undefined },
    { PURCHASE_WRITE_DATABASE: 'kkisi_purchase_staging' },
    { PURCHASE_STAGING_WRITES: '1' },
    { DATABASE_URL_PURCHASE_WRITE: production.DATABASE_URL },
    { DATABASE_URL_PURCHASE_WRITE: production.DATABASE_URL_WRITE },
    { DATABASE_URL_PURCHASE_WRITE: dsn('root') },
    { DATABASE_URL_PURCHASE_WRITE: dsn('n0000000_purchase', 'other.prod.invalid') },
    { PURCHASE_MODULE_ENABLED: 'true', PURCHASE_WRITES_ENABLED: undefined },
  ]) assert.throws(() => validatePurchaseWriteConfig({ ...production, ...patch }), /WRITE_NOT_CONFIGURED/);
  // The release flag alone never turns on local rehearsal writes, and the module flag never turns on any writes.
  assert.throws(() => validatePurchaseWriteConfig({ ...config, PURCHASE_WRITES_ENABLED: '1' }), /WRITE_NOT_CONFIGURED/);
});
