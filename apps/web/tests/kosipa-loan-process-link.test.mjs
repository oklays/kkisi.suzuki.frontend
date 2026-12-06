import assert from 'node:assert/strict';
import test from 'node:test';
import { legacyLoanProcessingUrl } from '../src/infrastructure/console/legacy-loan-processing.ts';

test('legacy loan processing keeps the document and authorized menu in the legacy detail URL', () => {
  const href = legacyLoanProcessingUrl('PIN/2026.12-01', 60, { KOSIPA_LEGACY_BASE_URL: 'http://127.0.0.1:8340/kosipa/' });
  const url = new URL(href);
  assert.equal(url.origin, 'http://127.0.0.1:8340');
  assert.equal(url.pathname, '/kosipa/mobile/pinjaman_mobile_c/detail');
  assert.equal(url.searchParams.get('doc_no'), 'PIN/2026.12-01');
  assert.equal(url.searchParams.get('id_sub_menu'), '60');
});

test('production uses the documented legacy origin and a local checkout requires explicit configuration', () => {
  assert.equal(legacyLoanProcessingUrl('PIN123', 60, { APP_ENV: 'production' }),
    'https://kosipa.kkisitb2.id/mobile/pinjaman_mobile_c/detail?id_sub_menu=60&doc_no=PIN123');
  assert.equal(legacyLoanProcessingUrl('PIN123', 60, {}), null);
});

test('invalid documents, menu IDs and unsafe destinations are refused', () => {
  for (const target of ['javascript:alert(1)', 'http://outside.invalid', 'https://user:pass@outside.invalid', 'https://outside.invalid?a=b', 'https://outside.invalid/#a']) {
    assert.equal(legacyLoanProcessingUrl('PIN123', 60, { KOSIPA_LEGACY_BASE_URL: target }), null);
  }
  assert.equal(legacyLoanProcessingUrl('PIN#123', 60, { APP_ENV: 'production' }), null);
  assert.equal(legacyLoanProcessingUrl('PIN123', 0, { APP_ENV: 'production' }), null);
});
