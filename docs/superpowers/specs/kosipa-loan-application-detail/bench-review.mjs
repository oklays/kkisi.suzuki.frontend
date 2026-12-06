import fs from 'node:fs';
import { parseEnv } from 'node:util';
import { randomBytes } from 'node:crypto';
import mysql from '../../../../apps/web/node_modules/mysql2/promise.js';
import { PrismaClient } from '../../../../apps/web/node_modules/@prisma/client/default.js';
import { PrismaKosipaMemberRequestRepository } from '../../../../apps/web/src/infrastructure/repositories/kosipa-member-request.repository.ts';
const { MARIADB_ROOT_PASSWORD } = parseEnv(fs.readFileSync('apps/web/.env.staging', 'utf8'));
const db = await mysql.createConnection({ host: '127.0.0.1', port: 3307, user: 'root', password: MARIADB_ROOT_PASSWORD });
const schema = `loan_review_bench_${randomBytes(5).toString('hex')}`;
let created = false;
let client;
try {
  const [[server]] = await db.query('SELECT @@hostname AS host, VERSION() AS version');
  if (server.host !== process.env.LOAN_BENCH_CONTAINER_HOST || !server.version.startsWith('11.4.')) throw new Error('LOAN_BENCH_TARGET_MISMATCH');
  await db.query("SET SESSION sql_mode = 'NO_AUTO_VALUE_ON_ZERO'");
  await db.query(`CREATE DATABASE \`${schema}\``);
  created = true;
  for (const table of ['m_anggota', 'm_jenis_pinjaman', 'm_pinjaman_mobile', 'trans_pinjaman_pengajuan', 'trans_pinjaman', 'trans_pinjaman_dtl', 'ref_menu']) {
    await db.query(`CREATE TABLE \`${schema}\`.\`${table}\` LIKE kkisi_staging.\`${table}\``);
    await db.query(`INSERT INTO \`${schema}\`.\`${table}\` SELECT * FROM kkisi_staging.\`${table}\``);
  }
  const [cases] = await db.query(`SELECT r.id FROM \`${schema}\`.trans_pinjaman_pengajuan r INNER JOIN \`${schema}\`.m_anggota m ON r.nik_kar=m.nik_kar
    WHERE EXISTS (SELECT 1 FROM \`${schema}\`.trans_pinjaman l WHERE l.nik=r.nik_kar AND l.doc_status='APPROVED' AND l.status_bayar='BELUM LUNAS') ORDER BY r.id DESC LIMIT 20`);
  let queries = 0;
  client = new PrismaClient({ datasourceUrl: `mysql://root:${encodeURIComponent(MARIADB_ROOT_PASSWORD)}@127.0.0.1:3307/${schema}?connection_limit=2`, log: [{ emit: 'event', level: 'query' }] });
  client.$on('query', () => { queries += 1; });
  const repo = new PrismaKosipaMemberRequestRepository(client);
  const fingerprint = data => JSON.stringify(data);
  const before = [];
  const rank = (list, q) => [...list].sort((a, b) => a - b)[Math.ceil(list.length * q) - 1].toFixed(2);
  const variants = ['original', 'indexed'];
  for (const mode of variants) {
    if (mode === 'indexed') {
      await db.query(`USE \`${schema}\``);
      const indexes = fs.readFileSync('docs/superpowers/specs/kosipa-loan-application-detail/indexes.review.sql', 'utf8')
        .split('\n').filter(line => line.startsWith('CREATE INDEX'));
      for (const sql of indexes) await db.query(sql);
    }
    const durations = [];
    const counts = [];
    const n = cases.length;
    await repo.loanReview(cases[0].id, true);
    for (let i = 0; i < n; i += 1) {
      const { id } = cases[i];
      const count = queries;
      const start = performance.now();
      const [data, fence] = await Promise.all([repo.loanReview(id, true), repo.fenceState('loan')]);
      durations.push(performance.now() - start);
      counts.push(queries - count);
      if (!data || !fence) throw new Error('LOAN_BENCH_READ_MISSING');
      if (mode === 'original') before.push(fingerprint({ data, fence }));
      else if (before[i] !== fingerprint({ data, fence })) throw new Error('LOAN_BENCH_RESULT_CHANGED');
    }
    console.log(JSON.stringify({ mode, samples: n, p50Ms: rank(durations, .5), p95Ms: rank(durations, .95), minStatements: Math.min(...counts), maxStatements: Math.max(...counts) }));
  }
} finally {
  await client?.$disconnect();
  if (created) await db.query(`DROP DATABASE \`${schema}\``);
  await db.end();
}
