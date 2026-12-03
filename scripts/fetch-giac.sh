#!/bin/sh
# Fetch upstream Giac (GPL-3, Bernard Parisse) to vendor/giac/. It is not committed: the repo is MIT,
# Giac stays a separate GPL-3 component that the app loads at runtime.
# The checksum is the version used and tested in graf-cas. A mismatch fails the script (exit 1) and installs
# nothing: the download goes to a temporary file that is verified first and moved into place atomically.
# To accept a new upstream version, review it, run the CAS tests, and update SHA below.
set -eu
cd "$(dirname "$0")/.."
URL=https://www-fourier.univ-grenoble-alpes.fr/~parisse/giacwasm.js
SHA=a39869bb02000d0baaf8a24907a57552ab4b63f1944b53c222db8fba2840cb7c
DIR=vendor/giac
FILE=$DIR/giacwasm.js

verify() {
  echo "$SHA  $1" | shasum -a 256 -c - >/dev/null 2>&1
}

mkdir -p "$DIR"
if [ -f "$FILE" ] && verify "$FILE"; then
  echo "Giac already present ($FILE)"
  exit 0
fi

# A missing file or one with the wrong hash is fetched again.
TMP=$(mktemp "$DIR/.giacwasm.XXXXXX")
trap 'rm -f "$TMP"' EXIT
curl -fsSL -A "Mozilla/5.0" -o "$TMP" "$URL"
if ! verify "$TMP"; then
  echo "ERROR: downloaded giacwasm.js does not match the pinned SHA-256 ($SHA). Not installed." >&2
  exit 1
fi
chmod 644 "$TMP"
mv -f "$TMP" "$FILE"
trap - EXIT
echo "Giac fetched and verified ($FILE)"
