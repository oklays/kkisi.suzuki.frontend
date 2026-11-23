import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildWithdrawals } from '../../src/features/savings/services/savings.ts';

const request = { id: 1, docNo: 'PNR-UJI-1', docDate: '2025-09-11', status: 'POSTING', type: 'SIMPANAN SUKARELA', amount: '2000000.00' };

test('a matching withdrawal decision supersedes a stale processing request without asserting payout', () => {
  const [item] = buildWithdrawals([{ ...request, ledger: { state: 'linked', status: 'APPROVED', detailStatus: 'APPROVED' } }]);
  assert.equal(item.status.label, 'Disetujui');
  assert.equal(item.ledgerApproved, true);
  assert.equal(item.reference, 'PNR-UJI-1');
  assert.equal(item.date, '11 Sep 2025');
  assert.equal(item.amountSen, 200_000_000);
});

test('withdrawal status requires compatible evidence and preserves valid direct decisions', () => {
  const linked = (status, detailStatus = status) => ({ state: 'linked', status, detailStatus });
  const none = { state: 'none' };
  const unverified = { state: 'unverified' };
  const cases = [
    ['OPEN', none, 'Menunggu persetujuan'],
    ['REJECTED', none, 'Ditolak'],
    ['APPROVED', none, 'Disetujui'],
    ['POSTING', none, 'Perlu konfirmasi koperasi'],
    ['POSTING', unverified, 'Perlu konfirmasi koperasi'],
    ['POSTING', linked('POSTING', null), 'Diproses'],
    ['OPEN', linked('POSTING', 'OPEN'), 'Diproses'],
    ['POSTING', linked('REJECTED'), 'Ditolak'],
    ['REJECTED', linked('REJECTED'), 'Ditolak'],
    ['REJECTED', linked('POSTING', null), 'Perlu konfirmasi koperasi'],
    ['APPROVED', linked('REJECTED'), 'Perlu konfirmasi koperasi'],
    ['POSTING', linked('APPROVED', null), 'Perlu konfirmasi koperasi'],
    ['POSTING', linked('APPROVED', 'REJECTED'), 'Perlu konfirmasi koperasi'],
    ['POSTING', linked('CANCELLED'), 'Perlu konfirmasi koperasi'],
    ['POSTING', linked('OPEN'), 'Perlu konfirmasi koperasi'],
    [' POsTING ', linked(' posting ', null), 'Diproses'],
    [null, none, 'Perlu konfirmasi koperasi'],
  ];
  for (const [status, ledger, label] of cases) {
    const [item] = buildWithdrawals([{ ...request, status, ledger }]);
    assert.equal(item.status.label, label, JSON.stringify({ status, ledger }));
    assert.equal(item.ledgerApproved, false);
  }
});

test('invalid legacy withdrawals disclose neither an impossible date nor a missing nominal as zero', () => {
  const [item] = buildWithdrawals([{ ...request, docDate: '2025-02-31', docNo: '  ', amount: null, status: 'APPROVED', ledger: { state: 'unverified' } }]);
  assert.equal(item.date, 'Tanggal tidak tercatat');
  assert.equal(item.reference, null);
  assert.equal(item.amountSen, null);
  assert.equal(item.status.label, 'Perlu konfirmasi koperasi');
});
