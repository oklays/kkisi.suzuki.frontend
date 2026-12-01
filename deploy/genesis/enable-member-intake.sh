#!/usr/bin/env bash
# Enable the PWA Anggota member intake on the .178 server (Simpanan Wajib share link, spec kosipa-full-access/fa-05).
# Run ON the server as root, AFTER the owner created the request writer in cPanel from
# docs/migration/sql/kosipa-member-request-writer-production.sql:
#   /opt/apps/genesis.web/enable-member-intake.sh n1608204_xxx
# The password is read with a hidden prompt and never leaves the server.
#
# What it changes (both .env.production files are backed up first; any failure restores both and recreates both apps):
#   genesis.web : KOSIPA_MEMBER_INTAKE_ENABLED=true, KOSIPA_REQUEST_WRITES_ENABLED=true, DATABASE_URL_KOSIPA_REQUEST_WRITE,
#                 MEMBER_INTAKE_KEYS (generated once, reused afterwards), `member.intake` added to KOSIPA_WRITE_OWNERSHIP
#   PWA Anggota : MEMBER_INTAKE_API_URL=http://genesis-web-netns:3000, MEMBER_INTAKE_KEYS (same ring), ENABLE_DEDUCTION_CHANGE=true
#   docker      : internal network kkisi-internal (no outbound route), attached live to both network namespaces
# Not changed: loan applications (ENABLE_LOAN_APPLICATION), console approval of deduction requests (`request.deduction` stays unowned,
# so approval remains in KOSIPA), the tunnels and every other container.
set -euo pipefail
G=/opt/apps/genesis.web; M=/opt/apps/kkisi-mobile
GENV="$G/.env.production"; MENV="$M/.env.production"
GCOMPOSE=(docker compose --env-file "$G/compose.env" -f "$G/repo/deploy/genesis/docker-compose.yml")
MCOMPOSE=(docker compose --env-file "$M/compose.env" -f "$M/repo/deploy/mobile_kkisi/docker-compose.yml")
INTAKE_URL=http://genesis-web-netns:3000
die() { echo "ERROR: $*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root"
DB_USER="${1:-}"
[[ "$DB_USER" =~ ^n1608204_[a-z0-9_]{2,30}$ ]] || die "usage: $0 <cpanel_db_user>   (looks like n1608204_xxx)"
[[ "$DB_USER" != "n1608204_kkisi" ]] || die "the legacy PHP account must never be used by genesis.web"
if grep -E "^DATABASE_URL[A-Z_]*=mysql://${DB_USER}:" "$GENV" | grep -qv '^DATABASE_URL_KOSIPA_REQUEST_WRITE='; then
  die "$DB_USER is already used by another connection (the request writer needs its own account)"
fi
LEDGER=$(grep -E '^KOSIPA_LEDGER_DATABASE=' "$GENV" | cut -d= -f2-)
[[ "$LEDGER" =~ ^[A-Za-z0-9_]{1,64}$ ]] || die "KOSIPA_LEDGER_DATABASE is not set on genesis.web"

read -rsp "Password for $DB_USER: " PW; echo
[[ -n "$PW" ]] || die "empty password"
ENC=$(PW="$PW" python3 -c 'import os, urllib.parse; print(urllib.parse.quote(os.environ["PW"], safe=""))')
unset PW
URL="mysql://${DB_USER}:${ENC}@127.0.0.1:3307/n1608204_smart_kopkar?connection_limit=1&max_idle_connection_lifetime=10&connect_timeout=10&pool_timeout=10"

echo "1/6 testing the account through the genesis tunnel (read-only statements)..."
docker exec -i -e U="$URL" -e LEDGER="$LEDGER" -w /app/apps/web genesis-web node --no-warnings --input-type=module -e '
import { PrismaClient } from "@prisma/client";
const p = new PrismaClient({ datasourceUrl: process.env.U });
try {
  const [r] = await p.$queryRaw`SELECT CURRENT_USER() u, DATABASE() db, @@hostname h`;
  const grants = (await p.$queryRaw`SHOW GRANTS`).map((row) => String(Object.values(row)[0]).replace(/[`\\]/g, ""));
  const privs = (g) => g.replace(/^GRANT /, "").split(" ON ")[0];
  const on = (g) => (g.split(" ON ")[1] ?? "").split(" TO ")[0];
  const relevant = grants.filter((g) => !/ USAGE ON /.test(g));
  console.log(`   ok: ${r.u} on ${r.h}, database ${r.db}`);
  for (const g of relevant) console.log(`   ${on(g)}: ${privs(g).replace(/\([^)]*\)/g, "(…)")}`);
  if (r.db !== "n1608204_smart_kopkar" || r.h !== "srv149.niagahoster.com") { console.error("   wrong server or database"); process.exit(2); }
  if (relevant.some((g) => /ALL PRIVILEGES|\bCREATE\b|\bDROP\b|\bALTER\b|\bINDEX\b|\bTRIGGER\b|\bDELETE\b/.test(privs(g)) || /WITH GRANT OPTION/.test(g))) { console.error("   account holds DDL/DELETE/ALL/GRANT OPTION: refuse (use the reviewed SQL exactly)"); process.exit(3); }
  // Column-level GRANTs are refused by this host (1 Dec 2026), so a database-wide SELECT, INSERT (owner decision) is accepted as well.
  if (!relevant.some((g) => /\bINSERT\b/.test(privs(g)) && ["n1608204_smart_kopkar.trans_simpanan_pengajuan", "n1608204_smart_kopkar.*"].includes(on(g)))) { console.error("   missing INSERT on trans_simpanan_pengajuan"); process.exit(3); }
  if (!relevant.some((g) => /\bINSERT\b/.test(privs(g)) && on(g) === `${process.env.LEDGER}.*`)) { console.error(`   missing INSERT on the ledger ${process.env.LEDGER}`); process.exit(3); }
} catch (e) { console.error("   login failed:", e.errorCode ?? e.code ?? e.name); process.exit(4); }
finally { await p.$disconnect(); }' || die "account test failed; nothing was changed"

echo "2/6 backing up both configurations..."
BAK="$G/releases/member-intake-$(date +%Y%m%dT%H%M%S)"; mkdir -m 700 -p "$BAK"
cp -p "$GENV" "$BAK/genesis.env.production"; cp -p "$MENV" "$BAK/mobile.env.production"

restore() {
  echo "restoring the previous configuration of both apps..." >&2
  cp -p "$BAK/genesis.env.production" "$GENV"; cp -p "$BAK/mobile.env.production" "$MENV"
  "${GCOMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1 || true
  "${MCOMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1 || true
}

echo "3/6 writing configuration..."
KEYS=$(grep -E '^MEMBER_INTAKE_KEYS=' "$GENV" | cut -d= -f2- || true)
[[ -n "$KEYS" ]] || KEYS="k1:$(openssl rand -base64 32)"
U="$URL" K="$KEYS" GENV="$GENV" MENV="$MENV" I="$INTAKE_URL" python3 - <<'PY'
import os
def setenv(path, values, ownership=None):
    lines = open(path).read().splitlines()
    out, seen = [], set()
    for line in lines:
        key = line.split('=', 1)[0] if '=' in line and not line.startswith('#') else None
        if key in values:
            out.append(f'{key}={values[key]}'); seen.add(key)
        elif key == 'KOSIPA_WRITE_OWNERSHIP' and ownership:
            items = [x for x in line.split('=', 1)[1].split(',') if x.strip()]
            if ownership not in items: items.append(ownership)
            out.append('KOSIPA_WRITE_OWNERSHIP=' + ','.join(items)); seen.add(key)
        else:
            out.append(line)
    for key, value in values.items():
        if key not in seen: out.append(f'{key}={value}')
    if ownership and 'KOSIPA_WRITE_OWNERSHIP' not in seen: out.append(f'KOSIPA_WRITE_OWNERSHIP={ownership}')
    tmp = path + '.tmp'
    with open(tmp, 'w') as f: f.write('\n'.join(out) + '\n')
    os.chmod(tmp, 0o600); os.replace(tmp, path)
setenv(os.environ['GENV'], {'KOSIPA_MEMBER_INTAKE_ENABLED': 'true', 'KOSIPA_REQUEST_WRITES_ENABLED': 'true',
       'DATABASE_URL_KOSIPA_REQUEST_WRITE': os.environ['U'], 'MEMBER_INTAKE_KEYS': os.environ['K']}, ownership='member.intake')
setenv(os.environ['MENV'], {'MEMBER_INTAKE_API_URL': os.environ['I'], 'MEMBER_INTAKE_KEYS': os.environ['K'], 'ENABLE_DEDUCTION_CHANGE': 'true'})
PY
grep -q '^ALLOW_PRODUCTION_DB_WRITE=true' "$GENV" || { restore; die "ALLOW_PRODUCTION_DB_WRITE is not true on genesis.web"; }

echo "4/6 internal network kkisi-internal..."
docker network inspect kkisi-internal >/dev/null 2>&1 || docker network create --internal kkisi-internal >/dev/null
for c in genesis-web-netns kkisi-mobile-netns; do
  docker inspect -f '{{json .NetworkSettings.Networks}}' "$c" | grep -q '"kkisi-internal"' || docker network connect kkisi-internal "$c"
done

echo "5/6 recreating genesis.web, then the PWA..."
"${GCOMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1
READY=""
for i in $(seq 1 45); do
  READY=$(curl -fsS --max-time 4 http://127.0.0.1:3140/health/ready 2>/dev/null || true)
  [[ "$READY" == *'"status":"ready"'* ]] && break; sleep 2
done
LINE=$(docker logs --since 3m genesis-web 2>&1 | grep '\[startup\]' | tail -1 || true)
[[ "$READY" == *'"status":"ready"'* && "$LINE" == *"configuration verified"* ]] || { restore; die "genesis.web did not become ready: ${LINE:-no startup line}"; }
echo "   $LINE"
"${MCOMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1
OK=""
for i in $(seq 1 45); do
  curl -fsS --max-time 4 -o /dev/null http://127.0.0.1:3150/health 2>/dev/null && { OK=1; break; }; sleep 2
done
[[ -n "$OK" ]] || { restore; die "the PWA did not become healthy"; }

echo "6/6 probing the intake from the PWA container (unsigned request: must be refused by the signature check, nothing written)..."
CODE=$(docker exec kkisi-mobile-web node -e 'fetch(process.argv[1]+"/api/internal/member-requests",{method:"POST",headers:{"content-type":"application/json"},body:"{}"}).then(r=>console.log(r.status)).catch(()=>console.log("unreachable"))' "$INTAKE_URL")
echo "   intake answered: $CODE"
case "$CODE" in
  401|403) ;;
  *) restore; die "intake not reachable or not configured (got $CODE)";;
esac
WRITER=$(docker exec -w /app/apps/web genesis-web node --no-warnings --experimental-strip-types --input-type=module -e 'import { kosipaRequestWritesAvailable } from "./src/infrastructure/db/prisma-kosipa-request-write.ts"; console.log(kosipaRequestWritesAvailable(process.env) ? "available" : "refused");' 2>/dev/null || echo "check-failed")
echo "   request writer: $WRITER"
[[ "$WRITER" == "available" ]] || { restore; die "the app refuses the request writer configuration ($WRITER)"; }
echo "done: member intake enabled with $DB_USER (backups: $BAK). Members can now submit at /simpanan-wajib; approval stays in KOSIPA."
