import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { isWajibDeduction, isWajibLinkNext, WAJIB_LINK_PATH } from '../../src/features/deductions/services/wajib-link.ts';
import { safeNextPath } from '../../src/lib/navigation/safe-next.ts';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('Simpanan Wajib deductions are recognised from the legacy jenis simpanan text only', () => {
  for (const t of ['SIMPANAN WAJIB', 'Simpanan Wajib', 'wajib']) assert.equal(isWajibDeduction(t), true, t);
  for (const t of ['SIMPANAN SUKARELA', 'SIMPANAN POKOK', 'WAJIBKAN', '', null]) assert.equal(isWajibDeduction(t), false, String(t));
});

test('the share link survives the login redirect and is recognised there', () => {
  assert.equal(WAJIB_LINK_PATH, '/simpanan-wajib');
  assert.equal(safeNextPath(WAJIB_LINK_PATH), WAJIB_LINK_PATH, 'login keeps the share link as next');
  assert.equal(isWajibLinkNext('/simpanan-wajib'), true);
  assert.equal(isWajibLinkNext('/simpanan-wajib?src=wa'), true);
  for (const n of ['/simpanan-wajibx', '/simpanan', '/beranda', '', null]) assert.equal(isWajibLinkNext(n), false, String(n));
});

test('the share page shows the active Wajib deduction first, then a Wajib-only form behind the same intake flag', () => {
  const page = read('src/app/(member)/simpanan-wajib/page.tsx');
  assert.ok(page.indexOf('<WajibDeductionHero') < page.indexOf('<DeductionChangeForm'), 'hero before the form');
  assert.match(page, /options=\{\[\{ type: wajib\.type, label: wajib\.label, monthlySen: wajib\.monthlySen \}\]\}/);
  assert.match(page, /enabled=\{flags\.enableDeductionChange\}/);
  const hero = read('src/features/deductions/components/WajibDeductionHero.tsx');
  assert.match(hero, /className="wajib-hero-amount"[^>]*>\{rupiahSen\(monthlySen\)\}/);
  const css = read('src/styles/screens.css');
  assert.match(css, /\.wajib-hero-amount \{[^}]*font-weight: 800;[^}]*color: var\(--yellow\);/);
});
