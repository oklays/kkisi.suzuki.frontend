#!/bin/bash
# Runbook C8 on .178: restore into an EMPTY kkisi-mariadb. Timed; stops on the first error. Run as root on .178.
#   restore-target.sh <dir>   with <dir>/accounts.sql (0600, from gen-accounts.py), the 3 legacy app-user dumps, nx/<5 app-user dumps>,
#   nx/n1608204_kkisi_member_view.sql.gz (cPanel, views only), routines-smart_kopkar.sql and triggers-console.sql (extract-objects.py).
# The import runs with sql_log_bin=0: the first full backup after the restore is the recovery base (runbook C13).
set -euo pipefail
D=${1:?dir}; LOG=$D/restore.log; : > "$LOG"
sqlc(){ docker exec -i kkisi-mariadb mariadb --show-warnings "--init-command=SET sql_log_bin=0" "$@"; }
export -f sqlc
n=$(docker exec kkisi-mariadb mariadb -N -e "SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME LIKE 'n1608204%'")
[ "$n" = 0 ] || { echo "target not empty ($n n1608204 schemas): refusing"; exit 1; }
step(){ local name=$1; shift; local t0=$(date +%s); "$@" >>"$LOG" 2>&1 || { echo "FAILED $name (see $LOG)"; tail -5 "$LOG"; exit 1; }; echo "$name $(( $(date +%s)-t0 ))s"; }
imp(){ zcat "$1" | sqlc "$2"; }
T0=$(date +%s); echo "start $(date '+%F %T %Z')"
step accounts bash -c "sqlc < $D/accounts.sql"
step databases bash -c "for db in smart_kopkar smart_kopkar_gudang smart_kopkar_toko kkisi_auth kkisi_console kkisi_member_auth kkisi_member_view kkisi_pss kosipa_ledger; do echo \"CREATE DATABASE \\\`n1608204_\$db\\\` CHARACTER SET latin1 COLLATE latin1_swedish_ci;\"; done | sqlc"
for db in n1608204_smart_kopkar n1608204_smart_kopkar_gudang n1608204_smart_kopkar_toko; do step $db imp $D/$db.sql.gz $db; done
step routines bash -c "sqlc n1608204_smart_kopkar < $D/routines-smart_kopkar.sql"
for db in n1608204_kkisi_auth n1608204_kkisi_console n1608204_kkisi_member_auth n1608204_kkisi_pss n1608204_kosipa_ledger; do step $db imp $D/nx/$db.sql.gz $db; done
step triggers-console bash -c "sqlc n1608204_kkisi_console < $D/triggers-console.sql"
step n1608204_kkisi_member_view imp $D/nx/n1608204_kkisi_member_view.sql.gz n1608204_kkisi_member_view
step flush bash -c "echo 'FLUSH PRIVILEGES;' | sqlc"
echo "total $(( $(date +%s)-T0 ))s end $(date '+%F %T %Z')"
echo "--- warning summary (code, count)"; grep -oE "^Warning \(Code [0-9]+\)" "$LOG" | sort | uniq -c || true
echo "ERROR lines: $(grep -c '^ERROR' "$LOG" || true)"
