#!/usr/bin/env bash
# Enable approve / reject of loans in the console on the .178 server (spec kosipa-full-access/fa-04/LOAN_DECISION.md section 8).
# Run ON the server as root, AFTER the owner created the writer in cPanel:
#   user n1608204_nxkloan: SELECT, UPDATE on n1608204_smart_kopkar; SELECT, INSERT on n1608204_kosipa_ledger; nothing else.
#   /opt/apps/genesis.web/enable-loan-decision.sh n1608204_nxkloan
# The password is read with a hidden prompt and never leaves the server. .env.production is backed up first; any failure restores it.
# Kill switch afterwards: KOSIPA_LOAN_WRITES_ENABLED=false, then recreate the web container.
set -euo pipefail
G=/opt/apps/genesis.web; ENVF="$G/.env.production"
COMPOSE=(docker compose --env-file "$G/compose.env" -f "$G/repo/deploy/genesis/docker-compose.yml")
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "run as root"
DB_USER="${1:-}"
[[ "$DB_USER" =~ ^n1608204_[a-z0-9_]{2,30}$ && "$DB_USER" != n1608204_kkisi ]] || die "usage: $0 n1608204_nxkloan"
if grep -E "^DATABASE_URL[A-Z_]*=mysql://${DB_USER}:" "$ENVF" | grep -qv '^DATABASE_URL_KOSIPA_LOAN_WRITE='; then die "$DB_USER is already used by another connection"; fi
grep -q '^ALLOW_PRODUCTION_DB_WRITE=true' "$ENVF" || die "ALLOW_PRODUCTION_DB_WRITE is not true"
LEDGER=$(grep -E '^KOSIPA_LEDGER_DATABASE=' "$ENVF" | cut -d= -f2-)
[[ "$LEDGER" =~ ^[A-Za-z0-9_]{1,64}$ ]] || die "KOSIPA_LEDGER_DATABASE is not set"
docker exec genesis-web grep -q KOSIPA_LOAN_ROLE_DECISIONS /app/apps/web/src/infrastructure/console/kosipa-ownership.ts || die "the running release does not support this yet"

test_account() {
  docker exec -i -e U -e LEDGER -w /app/apps/web genesis-web node --no-warnings --input-type=module - <<'JS'
import { PrismaClient } from '@prisma/client';
const p = new PrismaClient({ datasourceUrl: process.env.U });
let code = 0;
try {
  const grants = (await p.$queryRaw`SHOW GRANTS`).map((r) => String(Object.values(r)[0]).replace(/[`\\]/g, ''));
  const held = new Map();
  for (const g of grants) {
    const m = /^GRANT (.+) ON (\S+) TO /.exec(g); if (!m || m[1] === 'USAGE') continue;
    held.set(m[2], m[1].split(', ').sort().join(',') + (/WITH GRANT OPTION/.test(g) ? '+GRANT OPTION' : ''));
  }
  for (const [db, x] of held) console.log(`   ${db}: ${x}`);
  const want = new Map([['n1608204_smart_kopkar.*', 'SELECT,UPDATE'], [`${process.env.LEDGER}.*`, 'INSERT,SELECT']]);
  for (const [db, x] of want) if (held.get(db) !== x) { console.error(`   ${db} must hold exactly ${x}`); code = 3; }
  if (held.size !== want.size) { console.error('   the account holds rights on another database'); code = 3; }
} catch (e) {
  const auth = /Authentication failed|Access denied/i.test(String(e.message));
  console.error(auth ? '   the database refused this password' : `   the database could not be reached (${e.errorCode ?? e.code ?? e.name})`); code = auth ? 5 : 4;
}
await p.$disconnect(); process.exit(code);
JS
}
export LEDGER U
for TRY in 1 2 3; do
  read -rsp "Password for $DB_USER: " PW || die "no password given; nothing was changed"; echo
  [[ -n "$PW" ]] || die "empty password; nothing was changed"
  echo "1/3 testing the account (read-only, ${#PW} characters entered)..."
  ENC=$(PW="$PW" python3 -c 'import os, urllib.parse; print(urllib.parse.quote(os.environ["PW"], safe=""))'); unset PW
  U="mysql://${DB_USER}:${ENC}@127.0.0.1:3307/n1608204_smart_kopkar?connection_limit=1&max_idle_connection_lifetime=10&connect_timeout=10&pool_timeout=10"; unset ENC
  CODE=0; test_account || CODE=$?
  [[ $CODE -eq 0 ]] && break
  [[ $CODE -eq 5 && $TRY -lt 3 ]] || die "account test failed; nothing was changed"
done

echo "2/3 writing configuration and restarting..."
BAK="$G/releases/loan-decision-$(date +%Y%m%dT%H%M%S)"; mkdir -m 700 "$BAK"; cp -p "$ENVF" "$BAK/env.production"
restore() { trap - ERR; echo "restoring the previous configuration..." >&2; cp -p "$BAK/env.production" "$ENVF"; "${COMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1 || true; die "${1:-failed}; the previous configuration is back"; }
trap 'restore "unexpected failure"' ERR
ENVF="$ENVF" python3 - <<'PY'
import os
p = os.environ['ENVF']; lines = open(p).read().splitlines()
values = {'DATABASE_URL_KOSIPA_LOAN_WRITE': os.environ['U'], 'KOSIPA_LOAN_WRITES_ENABLED': 'true', 'KOSIPA_LOAN_DECISION_LEGACY_SHARED': 'true', 'KOSIPA_LOAN_ROLE_DECISIONS': 'true'}
out = []; owned = 0
for line in lines:
    key = line.split('=', 1)[0]
    if key in values: continue
    if key == 'KOSIPA_WRITE_OWNERSHIP':
        items = [x for x in line.split('=', 1)[1].split(',') if x.strip()]
        line = key + '=' + ','.join(items + ([] if 'loan.decision' in items else ['loan.decision'])); owned += 1
    out.append(line)
assert owned == 1, 'KOSIPA_WRITE_OWNERSHIP'
out += [f'{k}={v}' for k, v in values.items()]
fd = os.open(p + '.new', os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
with os.fdopen(fd, 'w') as f: f.write('\n'.join(out) + '\n')
os.replace(p + '.new', p)
PY
unset U
"${COMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1
READY=""
for _ in $(seq 1 45); do READY=$(curl -fsS --max-time 4 http://127.0.0.1:3140/health/ready 2>/dev/null || true); [[ "$READY" == *'"status":"ready"'* ]] && break; sleep 2; done
[[ "$READY" == *'"status":"ready"'* ]] || restore "the application did not become ready"

echo "3/3 checking the feature (read-only)..."
docker exec -i -w /app/apps/web genesis-web node --no-warnings --experimental-strip-types --input-type=module - <<'JS' || restore "feature check failed"
import { kosipaCommandServices } from './src/infrastructure/console/services.ts';
import { kosipaLoanWritesAvailable } from './src/infrastructure/db/prisma-kosipa-loan-write.ts';
const s = kosipaCommandServices();
const ok = kosipaLoanWritesAvailable() && s.ownership.owns('loan.decision') && s.loanDecisions.sharedWithLegacy && s.roleLoanDecisions === true;
console.log(ok ? '   loan decisions: available' : '   loan decisions: refused'); process.exit(ok ? 0 : 1);
JS
trap - ERR
echo "done: loans can be approved or rejected in the console. Disbursement stays in KOSIPA. Backup: $BAK"
