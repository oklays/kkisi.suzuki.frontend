#!/usr/bin/env bash
# Switch ON the production secure link (spec docs/superpowers/specs/public-simpanan-sukarela/22) on .178, AFTER
# provision-secure-link-db.sh and after deploying an image that contains the feature. Run ON .178 as root:
#   /opt/apps/genesis.web/enable-secure-link.sh --roles 1,2 [--wa-phone-number-id ID --wa-link-template NAME --wa-otp-template NAME] [--smtp-host H --smtp-user U --smtp-from F [--smtp-tls TLS|STARTTLS] [--smtp-port P]]
# Secrets are asked with hidden prompts (WhatsApp access token, SMTP password) or read from root-only files
# (--wa-token-file / --smtp-pass-file, mode 600). At least one delivery channel is required.
# --roles: console role ids allowed to create/send/revoke links (they also need KOSIPA member + savings view).
# Changes (backed up; any failure restores everything): genesis .env.production (PSS_* only), nginx location without access log
# for /simpanan-sukarela, recreates genesis-web. Rollback later: set PSS_PRODUCTION=0 (or remove it) and recreate genesis-web.
set -euo pipefail
umask 077
G=/opt/apps/genesis.web; GENV="$G/.env.production"; SITE=/etc/nginx/sites-available/genesis-web
COMPOSE=(docker compose --env-file "$G/compose.env" -f "$G/repo/deploy/genesis/docker-compose.yml")
die() { echo "ERROR: $*" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die "run as root"
grep -q '^DATABASE_URL_PSS=' "$GENV" || die "run provision-secure-link-db.sh first"

ROLES=""; WA_ID=""; WA_LINK=""; WA_OTP=""; WA_TOKEN_FILE=""; SMTP_HOST=""; SMTP_USER=""; SMTP_FROM=""; SMTP_TLS="TLS"; SMTP_PORT=""; SMTP_PASS_FILE=""
while [[ $# -gt 0 ]]; do case "$1" in
  --roles) ROLES="$2"; shift 2;; --wa-phone-number-id) WA_ID="$2"; shift 2;; --wa-link-template) WA_LINK="$2"; shift 2;; --wa-otp-template) WA_OTP="$2"; shift 2;;
  --wa-token-file) WA_TOKEN_FILE="$2"; shift 2;; --smtp-host) SMTP_HOST="$2"; shift 2;; --smtp-user) SMTP_USER="$2"; shift 2;; --smtp-from) SMTP_FROM="$2"; shift 2;;
  --smtp-tls) SMTP_TLS="$2"; shift 2;; --smtp-port) SMTP_PORT="$2"; shift 2;; --smtp-pass-file) SMTP_PASS_FILE="$2"; shift 2;;
  *) die "unknown option $1";; esac; done
[[ "$ROLES" =~ ^[1-9][0-9]{0,3}(,[1-9][0-9]{0,3})*$ ]] || die "--roles must be console role ids, e.g. 1,2"
[[ -n "$WA_ID" || -n "$SMTP_HOST" ]] || die "configure WhatsApp (--wa-*) and/or SMTP (--smtp-*)"
secret() { # secret <file-or-empty> <prompt>
  if [[ -n "$1" ]]; then [[ $(stat -c %a "$1") == 600 ]] || die "$1 must be mode 600"; tr -d '\r\n' < "$1"; else local v; read -rsp "$2: " v; echo >&2; printf '%s' "$v"; fi
}
WA_TOKEN=""; SMTP_PASS=""
if [[ -n "$WA_ID" ]]; then
  [[ "$WA_ID" =~ ^[0-9]{5,20}$ && "$WA_LINK" =~ ^[a-z0-9_]{1,512}$ && ( -z "$WA_OTP" || "$WA_OTP" =~ ^[a-z0-9_]{1,512}$ ) ]] || die "WhatsApp needs --wa-phone-number-id and --wa-link-template (--wa-otp-template optional: without it OTP goes by email)"
  [[ -n "$WA_OTP" || -n "$SMTP_HOST" ]] || die "without --wa-otp-template the OTP needs SMTP (--smtp-*)"
  WA_TOKEN=$(secret "$WA_TOKEN_FILE" "WhatsApp Cloud API access token"); [[ "$WA_TOKEN" =~ ^[A-Za-z0-9_-]{20,1024}$ ]] || die "access token looks invalid"
fi
if [[ -n "$SMTP_HOST" ]]; then
  [[ -n "$SMTP_USER" && -n "$SMTP_FROM" && "$SMTP_TLS" =~ ^(TLS|STARTTLS)$ ]] || die "SMTP needs --smtp-user, --smtp-from and --smtp-tls TLS|STARTTLS"
  SMTP_PASS=$(secret "$SMTP_PASS_FILE" "SMTP password for $SMTP_USER"); [[ -n "$SMTP_PASS" && "$SMTP_PASS" != *$'\n'* ]] || die "empty SMTP password"
fi

B="$G/releases/secure-link-enable-$(date +%Y%m%dT%H%M%S)"; mkdir -m 700 -p "$B"
cp -p "$GENV" "$B/genesis.env.production"; cp -p "$SITE" "$B/nginx-genesis-web"
restore() {
  echo "restoring the previous configuration..." >&2
  cp -p "$B/genesis.env.production" "$GENV"; cp -p "$B/nginx-genesis-web" "$SITE"; nginx -t >/dev/null 2>&1 && systemctl reload nginx || true
  "${COMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1 || true
}

echo "1/4 configuration..."
POLICY=$(ROLES="$ROLES" python3 -c '
import json, os
roles = [int(r) for r in os.environ["ROLES"].split(",")]
policy = {
  "branchesByCompanyId": {str(i): "KKISI" for i in range(1, 100)},   # one cooperative: production does not scope links by branch
  "rolesByRoleId": {str(r): ["STAFF_OPERATOR", "KOSIPA_SUPERVISOR"] for r in roles},
  "capabilitiesByAction": {a: ["kosipa.member.view", "kosipa.savings.view"] for a in ["VIEW_SUBMISSIONS", "ISSUE_LINK", "REISSUE_LINK", "REVOKE_LINK"]},
}
print(json.dumps(policy, separators=(",", ":")))')
SET=(PSS_PRODUCTION=1 PSS_INTAKE_ENABLED=1 PSS_OPERATOR_AUTH=CONSOLE "PSS_OPERATOR_POLICY_JSON=$POLICY")
[[ -n "$WA_ID" ]] && SET+=("PSS_WA_PHONE_NUMBER_ID=$WA_ID" "PSS_WA_ACCESS_TOKEN=$WA_TOKEN" "PSS_WA_TEMPLATE_LINK=$WA_LINK" "PSS_WA_TEMPLATE_OTP=$WA_OTP")
[[ -n "$SMTP_HOST" ]] && SET+=("PSS_SMTP_HOST=$SMTP_HOST" "PSS_SMTP_USER=$SMTP_USER" "PSS_SMTP_PASS=$SMTP_PASS" "PSS_SMTP_FROM=$SMTP_FROM" "PSS_SMTP_TLS=$SMTP_TLS" ${SMTP_PORT:+"PSS_SMTP_PORT=$SMTP_PORT"})
printf '%s\0' "${SET[@]}" | GENV="$GENV" python3 -c '
import os, sys
values = dict(item.split("=", 1) for item in sys.stdin.read().split("\0") if item)
path = os.environ["GENV"]; lines = open(path).read().splitlines(); out, seen = [], set()
for line in lines:
    key = line.split("=", 1)[0] if "=" in line and not line.startswith("#") else None
    if key in values: out.append(f"{key}={values[key]}"); seen.add(key)
    elif key == "PSS_OPERATOR_POLICY_FILE": continue           # the env JSON is the production source
    else: out.append(line)
out += [f"{k}={v}" for k, v in values.items() if k not in seen]
tmp = path + ".tmp"; open(tmp, "w").write("\n".join(out) + "\n"); os.chmod(tmp, 0o600); os.replace(tmp, path)'
unset WA_TOKEN SMTP_PASS

echo "2/4 nginx: no access log for /simpanan-sukarela..."
if ! grep -q 'location = /simpanan-sukarela' "$SITE"; then
  python3 - "$SITE" <<'PY'
import sys
path = sys.argv[1]; s = open(path).read()
block = """    # Secure link page: the WhatsApp URL button carries the private token in ?k=. Never log it.
    location = /simpanan-sukarela {
        access_log off;
        proxy_pass http://127.0.0.1:3140;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_read_timeout 60s;
    }

"""
anchor = "    location / {\n        proxy_pass http://127.0.0.1:3140;"
assert s.count(anchor) == 1, "nginx anchor not found"
open(path, "w").write(s.replace(anchor, block + anchor))
PY
  nginx -t >/dev/null 2>&1 || { restore; die "nginx -t failed"; }
  systemctl reload nginx
fi

echo "3/4 recreating genesis-web..."
"${COMPOSE[@]}" up -d --force-recreate --no-deps web >/dev/null 2>&1
READY=""
for i in $(seq 1 45); do READY=$(curl -fsS --max-time 4 http://127.0.0.1:3140/health/ready 2>/dev/null || true); [[ "$READY" == *'"status":"ready"'* ]] && break; sleep 2; done
[[ "$READY" == *'"status":"ready"'* ]] || { restore; die "genesis-web did not become ready"; }

echo "4/4 probing (no data written)..."
PAGE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 https://smart.kkisitb2.id/simpanan-sukarela)
PROBE=$(curl -s --max-time 15 -X POST -H 'Origin: https://smart.kkisitb2.id' -H "Authorization: Bearer $(printf 'x%.0s' {1..43})" https://smart.kkisitb2.id/api/public/simpanan-sukarela/validate)
echo "   page: $PAGE; unknown link: $PROBE"
[[ "$PAGE" == 200 && "$PROBE" == *LINK_INVALID* ]] || { restore; die "secure link did not answer as expected"; }
echo "done: secure link ON (backups: $B). Console: KOSIPA -> Link pengajuan simpanan."
