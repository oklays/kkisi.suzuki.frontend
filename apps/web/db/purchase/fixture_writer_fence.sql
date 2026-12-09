-- Synthetic fence state for the isolated command fixture. Apply after 004_writer_fence.sql.
-- Company 1 hands its purchase domain to Next.js through frozen. Company 2 stays on the legacy default.
INSERT IGNORE INTO nx_writer_account (account, domain) VALUES
  ('purchase_writer', 'purchase'), ('purchase_writer', 'stock'), ('purchase_fixture_pos', 'stock'), ('fence_operator', 'operator');
INSERT INTO nx_writer_fence (company_id, domain, owner, epoch, changed_at, changed_by, reason)
  SELECT 1, 'purchase', 'frozen', 1, NOW(6), 'fixture', 'Synthetic cutover rehearsal: freeze legacy purchase writes'
  FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM nx_writer_fence WHERE company_id = 1 AND domain = 'purchase');
UPDATE nx_writer_fence SET owner = 'nextjs', epoch = epoch + 1, changed_at = NOW(6), changed_by = 'fixture',
  reason = 'Synthetic cutover rehearsal: Next.js owns purchase writes'
  WHERE company_id = 1 AND domain = 'purchase' AND owner = 'frozen';
