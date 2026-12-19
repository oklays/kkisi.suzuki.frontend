<?php
/*
 * Read-only, byte-level snapshot of one database, for source/target comparison.
 * Runs under PHP 5.6+ with mysqli. Prints JSON to stdout and never prints credentials.
 *
 * Connection (choose one):
 *   SNAP_CI_CONFIG=/path/application/config/database.php   (legacy CodeIgniter config, group 'default')
 *   SNAP_HOST, SNAP_PORT, SNAP_USER, SNAP_PASS_FILE           (password read from a 0600 file)
 * SNAP_DB overrides the database name. SNAP_ROUTINES=1 also hashes routine bodies (needs a root-level login).
 *
 * Per base table: exact row count, max AUTO_INCREMENT column value, AUTO_INCREMENT counter,
 * and an order-independent content hash over HEX() of every column. HEX is byte-exact, so a
 * charset conversion or a changed zero-date shows up as a mismatch.
 */
error_reporting(E_ALL & ~E_NOTICE & ~E_WARNING);
if (getenv('SNAP_CI_CONFIG')) {
  define('BASEPATH', '/'); define('ENVIRONMENT', 'production');
  include getenv('SNAP_CI_CONFIG');
  $c = $db['default']; $host = $c['hostname']; $user = $c['username']; $pass = $c['password']; $name = $c['database']; $port = 3306;
  unset($db, $c);
} else {
  $host = getenv('SNAP_HOST'); $port = (int)(getenv('SNAP_PORT') ? getenv('SNAP_PORT') : 3306);
  $user = getenv('SNAP_USER'); $pass = rtrim(file_get_contents(getenv('SNAP_PASS_FILE')), "\r\n"); $name = null;
}
if (getenv('SNAP_DB')) $name = getenv('SNAP_DB');
$m = new mysqli($host, $user, $pass, $name, $port);
$pass = null;
if ($m->connect_errno) { fwrite(STDERR, "CONNECT_FAILED " . $m->connect_errno . "\n"); exit(2); }
$m->set_charset('utf8mb4');   // HEX() reads stored bytes, so the connection charset does not affect content hashes
function q($sql) { global $m; $r = $m->query($sql); if (!$r) { fwrite(STDERR, "SQL_ERROR " . $m->errno . " " . $m->error . "\n" . $sql . "\n"); exit(3); } return $r; }
function all($sql) { $r = q($sql); $a = array(); while ($x = $r->fetch_assoc()) $a[] = $x; return $a; }
function one($sql) { $r = q($sql)->fetch_row(); return $r ? $r[0] : null; }
function id($s) { return '`' . str_replace('`', '``', $s) . '`'; }

q("SET SESSION time_zone='+07:00'");
q("SET SESSION max_statement_time=0");
q("SET SESSION group_concat_max_len=1048576");
q("SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ");
q("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
$s = $m->real_escape_string($name);
$out = array(
  'database' => $name,
  'taken_at_wib' => one("SELECT NOW(6)"),
  'server' => all("SELECT VERSION() version, @@sql_mode sql_mode, @@character_set_server cs, @@collation_server coll, @@time_zone tz, @@system_time_zone stz, @@lower_case_table_names lctn, @@explicit_defaults_for_timestamp edft"),
  'schema' => all("SELECT DEFAULT_CHARACTER_SET_NAME cs, DEFAULT_COLLATION_NAME coll FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$s'"),
);
$cols = all("SELECT TABLE_NAME t, COLUMN_NAME c, COLUMN_TYPE ty, IS_NULLABLE n, COLUMN_DEFAULT d, EXTRA e, COLUMN_KEY k, CHARACTER_SET_NAME cs, COLLATION_NAME co
             FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='$s' ORDER BY TABLE_NAME, ORDINAL_POSITION");
$byTable = array(); foreach ($cols as $r) $byTable[$r['t']][] = $r;
$tables = all("SELECT TABLE_NAME n, TABLE_TYPE ty, ENGINE e, TABLE_COLLATION co, AUTO_INCREMENT ai, UPDATE_TIME ut FROM information_schema.TABLES WHERE TABLE_SCHEMA='$s' ORDER BY TABLE_NAME");
$idx = all("SELECT TABLE_NAME t, INDEX_NAME i, NON_UNIQUE u, SEQ_IN_INDEX q, COLUMN_NAME c, SUB_PART p FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='$s' ORDER BY 1,2,4");
$idxBy = array(); foreach ($idx as $r) $idxBy[$r['t']][] = $r;

foreach ($tables as $t) {
  $n = $t['n'];
  if ($t['ty'] !== 'BASE TABLE') continue;
  $parts = array(); $aiCol = null;
  foreach ($byTable[$n] as $c) {
    $parts[] = "IFNULL(HEX(" . id($c['c']) . "),'\\\\N')";
    if (strpos($c['e'], 'auto_increment') !== false) $aiCol = $c['c'];
  }
  $rowExpr = "MD5(CONCAT_WS('|'," . implode(',', $parts) . "))";
  $agg = q("SELECT COUNT(*) n,
                   COALESCE(SUM(CAST(CONV(SUBSTRING($rowExpr,1,15),16,10) AS UNSIGNED)),0) s1,
                   COALESCE(BIT_XOR(CAST(CONV(SUBSTRING($rowExpr,16,15),16,10) AS UNSIGNED)),0) x2
            FROM " . id($n))->fetch_assoc();
  $entry = array(
    'engine' => $t['e'], 'collation' => $t['co'], 'auto_increment' => $t['ai'], 'update_time' => $t['ut'],   // informational, not compared
    'rows' => $agg['n'], 'content_hash' => $agg['s1'] . ':' . $agg['x2'],
    'columns_hash' => md5(serialize($byTable[$n])),
    'indexes_hash' => md5(serialize(isset($idxBy[$n]) ? $idxBy[$n] : array())),
  );
  if ($aiCol) $entry['max_ai_col'] = one("SELECT MAX(" . id($aiCol) . ") FROM " . id($n));
  $out['tables'][$n] = $entry;
}
foreach (all("SELECT TABLE_NAME n, DEFINER d, SECURITY_TYPE st, CHECK_OPTION co, VIEW_DEFINITION v FROM information_schema.VIEWS WHERE TABLE_SCHEMA='$s'") as $v)
  $out['views'][$v['n']] = array('definer' => $v['d'], 'security' => $v['st'], 'check' => $v['co'], 'definition_md5' => md5($v['v']));
foreach (all("SELECT ROUTINE_NAME n, ROUTINE_TYPE ty, DEFINER d, SECURITY_TYPE st, SQL_MODE sm FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA='$s'") as $r) {
  $e = array('type' => $r['ty'], 'definer' => $r['d'], 'security' => $r['st'], 'sql_mode' => $r['sm']);
  if (getenv('SNAP_ROUTINES')) { $sc = q("SHOW CREATE " . $r['ty'] . " " . id($r['n']))->fetch_row(); $e['body_md5'] = md5($sc[2]); }
  $out['routines'][$r['n']] = $e;
}
$out['triggers'] = all("SELECT TRIGGER_NAME n, EVENT_OBJECT_TABLE t, ACTION_TIMING ti, EVENT_MANIPULATION ev, DEFINER d, MD5(ACTION_STATEMENT) body_md5 FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA='$s' ORDER BY 1");
$out['events'] = all("SELECT EVENT_NAME n, DEFINER d, STATUS st FROM information_schema.EVENTS WHERE EVENT_SCHEMA='$s' ORDER BY 1");
$out['foreign_keys'] = all("SELECT CONSTRAINT_NAME n, TABLE_NAME t, REFERENCED_TABLE_NAME r, UPDATE_RULE u, DELETE_RULE d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA='$s' ORDER BY 1");
$out['totals'] = array('base_tables' => isset($out['tables']) ? count($out['tables']) : 0,
  'views' => isset($out['views']) ? count($out['views']) : 0, 'routines' => isset($out['routines']) ? count($out['routines']) : 0,
  'rows' => isset($out['tables']) ? array_sum(array_map(function ($x) { return (int)$x['rows']; }, $out['tables'])) : 0);
$out['finished_at_wib'] = one("SELECT NOW(6)");
q("ROLLBACK");
echo json_encode($out, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_PARTIAL_OUTPUT_ON_ERROR), "\n";
