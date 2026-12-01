#!/usr/bin/env bash
# Provision the secure-link feature database on Niagahoster (spec docs/superpowers/specs/public-simpanan-sukarela/22). Run ON .178 as root:
#   /opt/apps/genesis.web/provision-secure-link-db.sh /opt/apps/genesis.web/repo/integration/public-savings/production/001_kkisi_pss.sql
# Creates (idempotent where possible):
#   database n1608204_kkisi_pss; runtime account n1608204_nxpss (SELECT, INSERT, UPDATE on that database ONLY);
#   a temporary DDL account n1608204_nxpssddl that creates the tables and is deleted again.
# Nothing touches smart_kopkar. Passwords are generated here and never printed. Writes DATABASE_URL_PSS, PSS_HASH_KEY and
# PSS_ENCRYPTION_KEY into genesis .env.production (backed up first). The feature stays OFF (PSS_PRODUCTION is not set).
set -euo pipefail
umask 077
G=/opt/apps/genesis.web; GENV="$G/.env.production"
SCHEMA="${1:-}"; DB=n1608204_kkisi_pss; APP=n1608204_nxpss; DDL=n1608204_nxpssddl
T=/opt/apps/kkisi-mobile/tunnel
NH=(ssh -T -i "$T/id_ed25519" -o IdentitiesOnly=yes -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile="$T/known_hosts" -o HostKeyAlgorithms=ssh-ed25519 -o ConnectTimeout=15 -p 65002 n1608204@srv149.niagahoster.com)
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "run as root"
[[ -f "$SCHEMA" ]] || die "usage: $0 <path to 001_kkisi_pss.sql>"
grep -vE '^\s*--' "$SCHEMA" | sed 's/--.*$//' | grep -qiE '\b(DROP|DELETE|TRUNCATE|GRANT|smart_kopkar)\b' && die "schema contains a forbidden statement"
grep -q '^DATABASE_URL_PSS=' "$GENV" && die "DATABASE_URL_PSS already set: provisioning was done before (nothing changed)"

W="$G/releases/secure-link-provision-$(date +%Y%m%dT%H%M%S)"; mkdir -m 700 -p "$W"
pw() { openssl rand -base64 48 | tr -dc 'A-Za-z0-9' | cut -c1-32 | tr -d '\n'; }
pw > "$W/app.pw"; pw > "$W/ddl.pw"
[[ $(wc -c < "$W/app.pw") -eq 32 && $(wc -c < "$W/ddl.pw") -eq 32 ]] || die "password generation failed"
cp -p "$GENV" "$W/genesis.env.production.before"

uapi() { # uapi <function> <args...>; prints status only
  "${NH[@]}" "out=\$(uapi --output=json Mysql $*); echo \"\$out\" | grep -oE '\"status\":[0-9]' | head -1; echo \"\$out\" | grep -oE '\"errors\":(null|\\[[^]]*\\])' | head -1"
}
uapi_with_password() { # uapi_with_password <function> <name-arg> < password-file
  "${NH[@]}" "umask 077; d=\$HOME/.pss-provision; mkdir -p \$d; cat > \$d/p; out=\$(uapi --output=json Mysql $1 $2 password=@\$d/p); rm -f \$d/p; echo \"\$out\" | grep -oE '\"status\":[0-9]' | head -1; echo \"\$out\" | grep -oE '\"errors\":(null|\\[[^]]*\\])' | head -1"
}
ok() { [[ "$1" == *'"status":1'* ]] || die "$2: $(echo "$1" | tail -1)"; }

echo "1/7 database $DB..."
if "${NH[@]}" "uapi --output=json Mysql list_databases" | grep -q "\"database\":\"$DB\""; then echo "   exists"; else ok "$(uapi create_database name=$DB)" create_database; fi
echo "2/7 accounts (runtime $APP, temporary $DDL)..."
ok "$(uapi_with_password create_user name=$APP < "$W/app.pw")" "create_user $APP"
ok "$(uapi_with_password create_user name=$DDL < "$W/ddl.pw")" "create_user $DDL"
cleanup_ddl() { uapi delete_user name=$DDL >/dev/null 2>&1 || true; }
trap cleanup_ddl EXIT
ok "$(uapi set_privileges_on_database user=$DDL database=$DB privileges=SELECT,CREATE,ALTER,INDEX,REFERENCES)" "ddl privileges"
echo "3/7 creating tables with the temporary account..."
{ printf '[client]\nuser=%s\npassword=%s\n' "$DDL" "$(cat "$W/ddl.pw")"; } > "$W/ddl.cnf"
# One connection: the client file and the schema travel on stdin, are split on the hosting side and removed afterwards.
"${NH[@]}" "umask 077; d=\$HOME/.pss-provision; mkdir -p \$d; awk -v d=\$d 'BEGIN{f=d\"/ddl.cnf\"} /^-----PSS-SCHEMA-----\$/{f=d\"/schema.sql\";next} {print > f}';
  mysql --defaults-extra-file=\$d/ddl.cnf --show-warnings $DB < \$d/schema.sql && mysql --defaults-extra-file=\$d/ddl.cnf -N -e 'SHOW TABLES' $DB | tr '\n' ' '; rc=\$?; rm -rf \$d; exit \$rc" \
  < <(cat "$W/ddl.cnf"; echo '-----PSS-SCHEMA-----'; cat "$SCHEMA") | sed 's/^/   tables: /' || die "schema creation failed (temporary account is removed on exit)"
echo; echo "4/7 removing the temporary DDL account..."
ok "$(uapi delete_user name=$DDL)" "delete_user $DDL"; trap - EXIT
echo "5/7 runtime privileges: SELECT, INSERT, UPDATE on $DB only..."
ok "$(uapi set_privileges_on_database user=$APP database=$DB privileges=SELECT,INSERT,UPDATE)" "app privileges"
echo "6/7 verifying through the genesis tunnel..."
URL="mysql://${APP}:$(cat "$W/app.pw")@127.0.0.1:3307/${DB}?connection_limit=2"
docker exec -i -e U="$URL" -w /app/apps/web genesis-web node --no-warnings --input-type=module -e '
import mysql from "mysql2/promise";
const c = await mysql.createConnection({ uri: process.env.U.replace(/[?].*$/, "") });
try {
  const [[me]] = await c.query("SELECT CURRENT_USER() u, DATABASE() db");
  const [tables] = await c.query("SHOW TABLES");
  const grants = (await c.query("SHOW GRANTS"))[0].map((r) => String(Object.values(r)[0]).replace(/IDENTIFIED BY PASSWORD \S+/, "<hash>"));
  console.log(`   ${me.u} on ${me.db}: ${tables.length} tables`); grants.forEach((g) => console.log("   " + g));
  if (tables.length !== 7 || grants.some((g) => /ALL PRIVILEGES|DELETE|DROP|ALTER|CREATE|GRANT OPTION|smart_kopkar/.test(g))) { console.error("   unexpected state"); process.exit(2); }
  await c.query("SELECT COUNT(*) FROM pss_link");
} finally { await c.end(); }' || die "verification failed (database and account were created; env NOT changed)"
echo "7/7 writing genesis configuration (feature stays OFF)..."
HASH=$(openssl rand -hex 32); ENC=$(openssl rand -hex 32)
[[ "$HASH" != "$ENC" ]] || die "key generation failed"
{ printf 'DATABASE_URL_PSS=%s\n' "$URL"; grep -q '^PSS_HASH_KEY=' "$GENV" || printf 'PSS_HASH_KEY=%s\n' "$HASH"; grep -q '^PSS_ENCRYPTION_KEY=' "$GENV" || printf 'PSS_ENCRYPTION_KEY=%s\n' "$ENC"; } >> "$GENV"
chmod 600 "$GENV"
shred -u "$W/app.pw" "$W/ddl.pw" "$W/ddl.cnf" 2>/dev/null || rm -f "$W/app.pw" "$W/ddl.pw" "$W/ddl.cnf"
echo "done: $DB ready, $APP has SELECT, INSERT, UPDATE only; keys and DSN written (backup: $W). PSS_PRODUCTION is still unset."
echo "IMPORTANT: back up PSS_ENCRYPTION_KEY offline; without it the stored evidence cannot be read."
