<?php
/*
 * Cross-check for users-grants-definers.md: each account reads ITS OWN grants.
 * OUTPUT CONTAINS PASSWORD HASHES: redirect to a 0600 file outside the repo, delete after sign-off.
 *
 *   GRANT_CI_CONFIGS="/home/n1608204/public_html/tokonew.kkisitb2.id/application/config/database.php ..."
 *   GRANT_DSN_FILE=/root/.kkisi-grants-dsns   (one mysql://user:pass@host:port/db per line, 0600)
 *   php grants-capture.php > /root/kkisi-grants-<side>.txt
 */
error_reporting(0);
$targets = array();
foreach (array_filter(explode(' ', (string)getenv('GRANT_CI_CONFIGS'))) as $cfg) {
  if (!defined('BASEPATH')) { define('BASEPATH', '/'); define('ENVIRONMENT', 'production'); }
  $db = array(); include $cfg; $c = $db['default'];
  $targets[] = array($c['hostname'], $c['username'], $c['password'], 3306);
}
if (getenv('GRANT_DSN_FILE')) {
  foreach (file(getenv('GRANT_DSN_FILE'), FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    $u = parse_url(trim($line));
    $targets[] = array($u['host'], rawurldecode($u['user']), rawurldecode($u['pass']), isset($u['port']) ? $u['port'] : 3306);
  }
}
$seen = array();
foreach ($targets as $t) {
  if (isset($seen[$t[1]])) continue; $seen[$t[1]] = 1;
  $m = new mysqli($t[0], $t[1], $t[2], null, $t[3]);
  if ($m->connect_errno) { echo "-- {$t[1]}: CONNECT_FAILED {$m->connect_errno}\n"; continue; }
  $who = $m->query('SELECT CURRENT_USER()')->fetch_row();
  echo "-- account " . $who[0] . "\n";
  $r = $m->query('SHOW CREATE USER CURRENT_USER()'); if ($r) { $x = $r->fetch_row(); echo $x[0] . ";\n"; }
  $r = $m->query('SHOW GRANTS'); while ($r && ($x = $r->fetch_row())) echo $x[0] . ";\n";
  $m->close();
}
