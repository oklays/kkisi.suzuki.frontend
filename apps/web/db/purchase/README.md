# Purchase database rehearsal

Use a dedicated loopback-only MariaDB container with fresh storage and private credentials. Create a synthetic `kkisi_purchase_staging` schema for command checks and a separate `kkisi_purchase_reconcile` schema for historical fixtures. The target version for this local rehearsal is MariaDB 11.4.13.

## Schema and accounts

1. Confirm `DATABASE()`, `@@hostname`, the MariaDB version and the container's mount and network configuration. Use fresh schemas with an InnoDB-compatible UTF-8 default.
2. Load the audited table definitions from `docs/superpowers/specs/pos-purchase-management/evidence/production-schema.sql` into the synthetic schemas. That file is evidence for reconstructing an empty fixture. Apply `001_purchase_metadata.sql` separately in the same schema. The three metadata tables start empty.
3. Load `fixture_base.sql` into both synthetic schemas and `fixture_reconciliation.sql` only into `kkisi_purchase_reconcile`. Company 1, actor 1, supplier 1 and item 1 are synthetic. Company 2 has its own item with the same barcode. The payment master definition comes from the isolated copy of the local staging volume.
4. Set up a SELECT-only account and a distinct `purchase_writer` account with credentials stored privately. Grant the application reader SELECT on the fixture tables used by the read routes. Give the reconciliation reader SELECT on its copy of the business tables. Render `__AUTH_HOST__` in `003_purchase_staging_grants.sql.tpl` for the writer's actual account host and apply the resulting grants. Use `SHOW GRANTS` to check events and command results have SELECT and INSERT alone. Keep credential material and authentication hashes outside operator evidence.
5. Put the reader and writer DSNs in a mode-0600 environment file as `DATABASE_URL` and `DATABASE_URL_PURCHASE_WRITE`. Use `PURCHASE_STAGING_WRITES=1`, `PURCHASE_WRITE_DATABASE=kkisi_purchase_staging` and `PURCHASE_DB_TESTS=1` for the isolated command tests.

`fixture_command_scenarios.sql` adds the SO-locked item, the item whose stock cache differs from the five-source calculation, item 5 with a counted negative balance, item 6 for reversal and price checks, and a price-editor role 3 with `items_edit`. Writer grants cannot recreate a negative balance, so the negative-stock test reports a skip once item 5 is no longer negative. Reapply its stock entry and cache to rerun it. To run the POS overlap scenario, load `db_buka_kasir`, `db_kasir`, `db_cart` and `db_salespayments` from `apps/web/tests/fixtures/pos-schema.sql`, then apply `fixture_pos.sql`. Use a separate POS writer with SELECT on company, actor identity columns, roles, permissions, register, item and sales tables, INSERT on the three sales tables, UPDATE only on item stock, and SELECT/DELETE on the cart. Keep the command fixture and reconciliation fixture independent.

```sh
node --env-file="$purchase_fixture_env" --experimental-strip-types --test \
  apps/web/tests/purchase-migration.test.mjs apps/web/tests/purchase-db.test.mjs
```

## Index rehearsal

Record each existing key's ordered columns, uniqueness and prefix lengths from `information_schema.STATISTICS`. A pre-existing `(company_id,purchase_date)` InnoDB index already carries the primary key implicitly. The conditional addition in `002_purchase_indexes.sql` preserves this index when its name and layout match. Review any differing layout or same-name key before executing the migration.

Recheck blank codes and duplicate `(company_id,purchase_code)` groups. Use `EXPLAIN` for company/date, supplier/status, detail and payment/return readers. Test numbering with parallel commands and confirm the scheduled writer fence. Use the file only on the attested isolated clone during rehearsal. The online algorithm and lock clause reject unavailable execution modes. The brief metadata lock still needs a bounded window. Capture before/after indexes, size, write cost and lock behavior.

Each DDL statement commits independently. If a later statement fails, compare the actual index inventory with the baseline before retrying or applying an inverse. Remove only the added indexes listed in that copy's inventory. A pre-existing equivalent key belongs outside the inverse. After any accepted command, application rollback preserves commercial rows, metadata, events and command keys.

## Private reconciliation

Supply a loopback DSN in `PURCHASE_RECONCILE_URL`, an independently attested `@@hostname` and an isolated backup or fixture watermark. The output path must be absolute. The CLI creates a new mode-0600 file and emits only a candidate count to stdout. It checks account grants for a read-only connection, opens a consistent read-only transaction and rolls it back.

```sh
node --env-file="$purchase_reconcile_env" apps/web/scripts/purchase-reconcile-readonly.mjs \
  --server "$purchase_reconcile_hostname" --watermark "$purchase_reconcile_watermark" \
  --output "$purchase_private_directory/reconciliation.json"
```

Keep the report private. Its record IDs and overlap relationships identify review candidates. Document recovery proof, proposed values, affected readers, exact deltas and inverse steps in a separately approved per-record remediation plan. Historical cost, pre-movement stock and gross value can require original documents or earlier verified snapshots. The report preserves unknown values as null.
