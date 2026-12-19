<?php
// Read-only migration inventory. Prints no credentials. Usage: php inv.php <ci-app-dir>
error_reporting(0);
define('BASEPATH', '/'); define('ENVIRONMENT', 'production');
include '/home/n1608204/public_html/' . $argv[1] . '/application/config/database.php';
$c = $db['default']; if (!empty($argv[2])) $c['database'] = $argv[2];
$m = new mysqli($c['hostname'], $c['username'], $c['password'], $c['database']);
if ($m->connect_errno) { fwrite(STDERR, "CONNECT_FAILED\n"); exit(2); }
unset($c['password'], $db);
$m->set_charset('utf8mb4');
function rows($sql) { global $m; $r = $m->query($sql); if (!$r) return array('error' => $m->errno . ' ' . $m->error); if ($r === true) return array(); $a = array(); while ($x = $r->fetch_assoc()) $a[] = $x; return $a; }
function one($sql) { $r = rows($sql); return isset($r['error']) ? $r : (count($r) ? array_values($r[0])[0] : null); }
$m->query("SET SESSION time_zone='+07:00'");
$m->query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
$m->query('START TRANSACTION READ ONLY');
$m->query('SET SESSION max_statement_time=30');
$s = $m->real_escape_string($c['database']);
$out = array('collected_at_wib' => one('SELECT NOW()'), 'database' => $c['database'], 'user' => $c['username'], 'tx_read_only' => one('SELECT @@tx_read_only'));
$out['server'] = rows("SELECT VERSION() version, @@version_comment comment, @@sql_mode sql_mode, @@global.time_zone global_tz, @@system_time_zone system_tz, @@lower_case_table_names lctn, @@character_set_server cs_server, @@collation_server coll_server, @@innodb_file_per_table fpt, @@max_allowed_packet max_packet, @@log_bin log_bin, @@binlog_format binlog_format, @@event_scheduler event_scheduler, @@explicit_defaults_for_timestamp edft, @@innodb_default_row_format row_format, @@default_storage_engine engine");
$out['schema'] = rows("SELECT DEFAULT_CHARACTER_SET_NAME cs, DEFAULT_COLLATION_NAME coll FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$s'");
$out['grants_self'] = array_map(function ($r) { return preg_replace("/PASSWORD '[^']*'/", "PASSWORD '***'", array_values($r)[0]); }, rows('SHOW GRANTS'));
$out['tables'] = rows("SELECT TABLE_NAME name, TABLE_TYPE type, ENGINE engine, TABLE_ROWS est_rows, DATA_LENGTH data_b, INDEX_LENGTH index_b, AUTO_INCREMENT ai, TABLE_COLLATION coll, CREATE_TIME created, UPDATE_TIME updated, ROW_FORMAT row_format FROM information_schema.TABLES WHERE TABLE_SCHEMA='$s' ORDER BY TABLE_NAME");
$out['views'] = rows("SELECT TABLE_NAME name, DEFINER definer, SECURITY_TYPE security, CHECK_OPTION chk FROM information_schema.VIEWS WHERE TABLE_SCHEMA='$s'");
$out['routines'] = rows("SELECT ROUTINE_NAME name, ROUTINE_TYPE type, DEFINER definer, SECURITY_TYPE security, SQL_MODE sql_mode, CREATED created, LAST_ALTERED altered FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='$s'");
$out['triggers'] = rows("SELECT TRIGGER_NAME name, EVENT_OBJECT_TABLE tbl, ACTION_TIMING timing, EVENT_MANIPULATION ev, DEFINER definer, SQL_MODE sql_mode FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='$s'");
$out['events'] = rows("SELECT EVENT_NAME name, DEFINER definer, STATUS status, EVENT_TYPE type, INTERVAL_VALUE iv, INTERVAL_FIELD f, LAST_EXECUTED last FROM information_schema.EVENTS WHERE EVENT_SCHEMA='$s'");
$out['fks'] = one("SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='$s'");
$out['column_collations'] = rows("SELECT CHARACTER_SET_NAME cs, COLLATION_NAME coll, COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$s' AND COLLATION_NAME IS NOT NULL GROUP BY 1,2");
$out['generated_cols'] = one("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$s' AND EXTRA LIKE '%GENERATED%'");
// exact counts and freshness per base table
$cols = rows("SELECT TABLE_NAME t, COLUMN_NAME c, DATA_TYPE d, COLUMN_KEY k, EXTRA e FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$s' ORDER BY TABLE_NAME, ORDINAL_POSITION");
$by = array(); foreach ($cols as $r) $by[$r['t']][] = $r;
$fresh = array();
foreach ($out['tables'] as $t) {
  if ($t['type'] !== 'BASE TABLE') continue;
  $n = $t['name']; $q = '`' . str_replace('`', '``', $n) . '`';
  $f = array('rows' => one("SELECT COUNT(*) FROM $q"));
  $pk = null; $ts = array(); $zero = array();
  foreach ($by[$n] as $col) {
    if ($col['k'] === 'PRI' && strpos($col['e'], 'auto_increment') !== false) $pk = $col['c'];
    if (in_array($col['d'], array('datetime', 'timestamp', 'date'))) $ts[] = $col['c'];
  }
  if ($pk) $f['max_pk'] = one("SELECT MAX(`$pk`) FROM $q");
  $pref = array();
  foreach ($ts as $tc) if (preg_match('/(creat|updat|modif|tgl|tanggal|date|time|_at$)/i', $tc)) $pref[] = $tc;
  foreach (array_slice($pref, 0, 3) as $tc) $f['max'][$tc] = one("SELECT MAX(`$tc`) FROM $q WHERE `$tc` <= NOW() + INTERVAL 1 DAY");
  foreach ($ts as $tc) { $z = one("SELECT COUNT(*) FROM $q WHERE `$tc` = '0000-00-00'"); if (is_numeric($z) && $z > 0) $zero[$tc] = (int)$z; }
  if ($zero) $f['zero_dates'] = $zero;
  $fresh[$n] = $f;
}
$out['fresh'] = $fresh;
$m->rollback();
echo json_encode($out, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES);
