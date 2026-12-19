#!/bin/sh
# Debian stretch is archived and its signing keys expired, so apt refuses the Release files (EXPKEYSIG).
# Owner decision 19 Dec 2026 (option 1): verify each Release signature ourselves with gpgv against the
# stretch keys shipped in the image, then let apt use the lists only if its downloaded Release files are
# byte-identical to the verified ones. apt still checks Packages and .deb hashes against those Release files.
set -eu

ARCHIVE=http://archive.debian.org
# Primary fingerprints: stretch archive automatic, stretch security automatic, stretch stable release.
ALLOWED="E1CF20DDFFE4B89E802658F1E0B11894F66AEC98 6ED6F5CB5FA6FB2F460AE88EEDA0D2388AE22BA9 067E3C456BAE240ACEE88F6FEF0F382A1A7B6500"
KEYRINGS="--keyring /etc/apt/trusted.gpg.d/debian-archive-stretch-automatic.gpg --keyring /etc/apt/trusted.gpg.d/debian-archive-stretch-security-automatic.gpg --keyring /etc/apt/trusted.gpg.d/debian-archive-stretch-stable.gpg"
WORK=$(mktemp -d)

check_status() { # $1 = gpgv status file
	if grep -q '^\[GNUPG:\] BADSIG' "$1"; then echo "BADSIG in $2" >&2; exit 1; fi
	ok=0
	for fpr in $(awk '$2 == "VALIDSIG" { print $NF }' "$1"); do
		for allowed in $ALLOWED; do [ "$fpr" = "$allowed" ] && ok=1; done
	done
	[ "$ok" = 1 ] || { echo "no valid stretch signature on $2" >&2; exit 1; }
	echo "verified $2"
}

curl -fsS -o "$WORK/main_Release" "$ARCHIVE/debian/dists/stretch/Release"
curl -fsS -o "$WORK/main_Release.gpg" "$ARCHIVE/debian/dists/stretch/Release.gpg"
gpgv --status-fd 1 $KEYRINGS "$WORK/main_Release.gpg" "$WORK/main_Release" > "$WORK/main.status" 2>/dev/null || true
check_status "$WORK/main.status" stretch/Release

curl -fsS -o "$WORK/security_InRelease" "$ARCHIVE/debian-security/dists/stretch/updates/InRelease"
gpgv --status-fd 1 --output "$WORK/security_payload" $KEYRINGS "$WORK/security_InRelease" > "$WORK/security.status" 2>/dev/null || true
check_status "$WORK/security.status" stretch/updates/InRelease

printf 'deb [trusted=yes] %s/debian stretch main\ndeb [trusted=yes] %s/debian-security stretch/updates main\n' "$ARCHIVE" "$ARCHIVE" > /etc/apt/sources.list
apt-get -o Acquire::Check-Valid-Until=false update

L=/var/lib/apt/lists
cmp "$WORK/main_Release" "$L/archive.debian.org_debian_dists_stretch_Release"
# apt stores the refused InRelease as ..._updates_Release: accept the whole clearsigned file or exactly its verified payload.
SEC="$L/archive.debian.org_debian-security_dists_stretch_updates_Release"
cmp -s "$WORK/security_InRelease" "$SEC" || cmp "$WORK/security_payload" "$SEC"
echo "apt lists match the verified Release files"
rm -rf "$WORK"
