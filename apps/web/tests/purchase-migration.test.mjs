import assert from 'node:assert/strict';
import { test } from 'node:test';
import mysql from 'mysql2/promise';

const enabled = process.env.PURCHASE_DB_TESTS === '1';
const denied = (error) => [1044, 1142, 1143].includes(error.errno);

test('fixture enforces metadata uniqueness, JSON constraints and read/write privilege boundaries', { skip: !enabled }, async () => {
  const urls = [process.env.DATABASE_URL, process.env.DATABASE_URL_PURCHASE_WRITE].map((value) => new URL(value));
  for (const url of urls) {
    assert.equal(url.protocol, 'mysql:');
    assert.equal(url.hostname, '127.0.0.1');
    assert.equal(url.pathname, '/kkisi_purchase_staging');
    url.search = '';
  }
  assert.equal(urls[0].port, urls[1].port);
  assert.notEqual(urls[0].username, urls[1].username);
  const [reader, writer] = await Promise.all(urls.map((url) => mysql.createConnection(url.toString())));
  try {
    await assert.rejects(reader.query('UPDATE db_items SET stock=stock WHERE id=-1'), denied);
    await assert.rejects(writer.query('SELECT password FROM db_users WHERE id=-1'), denied);
    await assert.rejects(writer.query('UPDATE db_items SET status_so=0 WHERE id=-1'), denied);
    await assert.rejects(writer.query('DELETE FROM db_purchase WHERE id=-1'), denied);
    await assert.rejects(writer.query('DELETE FROM nx_purchase_event WHERE id=0'), denied);
    await assert.rejects(writer.query('UPDATE nx_purchase_event SET reason=? WHERE id=0', ['fixture']), denied);
    await assert.rejects(writer.query('UPDATE nx_purchase_command SET result_json=? WHERE company_id=-1', ['{}']), denied);
    await assert.rejects(writer.query('DELETE FROM nx_purchase_command WHERE company_id=-1'), denied);
    await assert.rejects(writer.query('CREATE TABLE purchase_forbidden_ddl (id INT)'), denied);

    await writer.beginTransaction();
    const purchaseId = -2147483647;
    const event = `INSERT INTO nx_purchase_event
      (company_id,purchase_id,version,actor_id,operation,source_table,source_id,reason,snapshot_json,created_at)
      VALUES (1,?,1,1,'create','db_purchase',0,'fixture',?,UTC_TIMESTAMP(6))`;
    await assert.rejects(writer.execute(event, [purchaseId, '{']), (error) => error.errno === 4025);
    const [valid] = await writer.execute(event, [purchaseId, '{"proof":"fixture"}']);
    await assert.rejects(writer.execute(event, [purchaseId, '{}']), { code: 'ER_DUP_ENTRY' });
    const command = `INSERT INTO nx_purchase_command
      (company_id,command_key,actor_id,operation,request_hash,purchase_id,event_id,result_json,committed_at)
      VALUES (?,UNHEX('0102'),1,'create',UNHEX(REPEAT('00',32)),?,?,?,UTC_TIMESTAMP(6))`;
    await assert.rejects(writer.execute(command, [1, purchaseId, valid.insertId, '{']), (error) => error.errno === 4025);
    await writer.execute(command, [1, purchaseId, valid.insertId, '{}']);
    await assert.rejects(writer.execute(command, [1, purchaseId, valid.insertId, '{}']), { code: 'ER_DUP_ENTRY' });
    await writer.execute(command, [2, purchaseId, valid.insertId, '{}']);
    await writer.rollback();
    const [[report]] = await reader.execute('SELECT COUNT(*) count FROM nx_purchase_event WHERE purchase_id=?', [purchaseId]);
    assert.equal(Number(report.count), 0);
  } finally {
    await Promise.all([reader.end(), writer.end()]);
  }
});
