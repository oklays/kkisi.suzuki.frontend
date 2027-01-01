import test from 'node:test';
import assert from 'node:assert/strict';
import { requestAmount, requestDifference, requestMonth, requestStamp, requestStatus } from '../src/components/console/kosipa/member-request-display.ts';

test('displays exact, signed historical differences and keeps missing figures absent', () => {
  assert.deepEqual(requestDifference('100000.0001', '250000.0002'), { label: '+Rp150.000,0001', tone: 'increase' });
  assert.deepEqual(requestDifference('10.50', '10.05'), { label: '-Rp0,45', tone: 'decrease' });
  assert.deepEqual(requestDifference('1000', '1000.00'), { label: 'Rp0', tone: 'same' });
  assert.deepEqual(requestDifference(null, '1000'), { label: '—', tone: 'unknown' });
  assert.equal(requestAmount('0'), 'Rp0');
  assert.equal(requestAmount(null), '—');
  assert.equal(requestMonth('2027-01'), 'Januari 2027');
  assert.equal(requestMonth('2027-00'), '—');
  assert.equal(requestStatus('POSTING'), 'Diproses');
});

test('stored Jakarta timestamps read as Indonesian dates without shifting the time', () => {
  assert.equal(requestStamp('2026-12-31 18:08:00'), '31 Desember 2026, 18.08 WIB');
  assert.equal(requestStamp('2026-12-31'), '31 Desember 2026');
  assert.deepEqual([requestStamp(null), requestStamp('0000-00-00'), requestStamp('2026-02-31')], ['—', '0000-00-00', '—']);
});
