import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { visibleNavigation } from '@koperasi/domain/console/navigation';
import { isCashierRoleName, kosipaRoleReadAllowed } from '@koperasi/domain/console/capabilities';
import { CONSOLE_NAVIGATION, deployedNavigation } from '../src/features/console/navigation.ts';
import { PERSONAS, evaluatePersona } from './support/personas.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ids = (caps) => visibleNavigation(deployedNavigation(false, false), new Set(caps)).flatMap((g) => g.items.map((i) => i.id));

test('menu "Link Simpanan Wajib" sits in KOSIPA right after "Setoran simpanan" and needs kosipa.savings.view', () => {
  const entry = CONSOLE_NAVIGATION.find((e) => e.id === 'kosipa-wajib-link');
  assert.deepEqual([entry.section, entry.label, entry.href, entry.anyOf], ['kosipa', 'Link Simpanan Wajib', '/console/kosipa/simpanan/link-wajib', ['kosipa.savings.view']]);
  const kosipa = ids(['kosipa.savings.view', 'kosipa.member.view']).filter((id) => id.startsWith('kosipa-'));
  assert.equal(kosipa[kosipa.indexOf('kosipa-savings-deposits') + 1], 'kosipa-wajib-link');
  assert.ok(!ids(['kosipa.member.view', 'kosipa.loan.view']).includes('kosipa-wajib-link'), 'no savings view -> no menu');
});

test('a cashier never sees the menu: no KOSIPA capability in role mode, and the cashier persona has no entry', async () => {
  for (const name of ['KASIR', 'Kasir Toko', 'cashier']) { assert.equal(isCashierRoleName(name), true); assert.equal(kosipaRoleReadAllowed(name, 1), false); }
  assert.ok(!ids(['toko.pos.checkout', 'toko.sales.view']).includes('kosipa-wajib-link'));
  const cashier = PERSONAS.find((p) => p.id === 'toko-cashier');
  assert.ok(!(await evaluatePersona(cashier)).nav.includes('kosipa-wajib-link'));
});

test('the page checks its own capability after the session guard and fails closed without MEMBER_APP_ORIGIN', () => {
  const page = read('src/app/console/kosipa/simpanan/link-wajib/page.tsx');
  const guardAt = page.indexOf('requireConsoleSession('), capAt = page.indexOf("auth.capabilities.has('kosipa.savings.view')");
  assert.ok(guardAt > 0 && capAt > guardAt, 'session guard first, then its own capability check');
  assert.match(page, /!link\s*\n?\s*\? <FeedbackState kind="error" title=\{<> Link belum dikonfigurasi <\/>\}>/);
  assert.match(page, /canExport=\{canList && auth\.capabilities\.has\('kosipa\.report\.export'\)\}/);
});

test('MEMBER_APP_ORIGIN -> https://<origin>/simpanan-wajib; unset or http in production -> null', async () => {
  const { memberAppLink } = await import('../src/infrastructure/console/wajib-link.ts');
  assert.equal(memberAppLink({ APP_ENV: 'production', MEMBER_APP_ORIGIN: 'https://app.kkisitb2.id' }), 'https://app.kkisitb2.id/simpanan-wajib');
  assert.equal(memberAppLink({ APP_ENV: 'production' }), null);
  assert.equal(memberAppLink({ APP_ENV: 'production', MEMBER_APP_ORIGIN: 'http://app.kkisitb2.id' }), null);
});

test('the API: GET reads only, every POST demands CSRF, the member SQL is parameterised and bounded', () => {
  const handler = read('src/infrastructure/console/wajib-link.ts');
  assert.match(handler, /write \? await guard\(services, request, \{ csrf: true \}\) : await guard\(services, request\)/);
  const repo = read('src/infrastructure/repositories/kosipa-wajib-link.repository.ts');
  assert.doesNotMatch(repo, /\$queryRawUnsafe|\$executeRaw/, 'read-only, no unsafe SQL');
  assert.match(repo, /LIMIT \$\{Math\.min\(50, limit\)\}/);
  assert.match(repo, /LIMIT \$\{bounded\}/);
  for (const op of ['batch', 'event', 'export']) assert.match(read(`src/app/api/kosipa/wajib-link/${op}/route.ts`), /export async function POST/);
  for (const op of ['members', 'options']) assert.match(read(`src/app/api/kosipa/wajib-link/${op}/route.ts`), /export async function GET/);
});
