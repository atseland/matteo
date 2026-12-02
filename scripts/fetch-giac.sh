#!/bin/sh
# Fetch upstream Giac (GPL-3, Bernard Parisse) to vendor/giac/. It is not committed: the repo is MIT,
# Giac stays a separate GPL-3 component that the app loads at runtime.
# The checksum is the version used and tested in graf-cas; a mismatch means upstream changed.
set -e
cd "$(dirname "$0")/.."
URL=https://www-fourier.univ-grenoble-alpes.fr/~parisse/giacwasm.js
SHA=a39869bb02000d0baaf8a24907a57552ab4b63f1944b53c222db8fba2840cb7c
mkdir -p vendor/giac
if [ -f vendor/giac/giacwasm.js ] && echo "$SHA  vendor/giac/giacwasm.js" | shasum -a 256 -c - >/dev/null 2>&1; then
  echo "Giac already present (vendor/giac/giacwasm.js)"
  exit 0
fi
curl -fsSL -A "Mozilla/5.0" -o vendor/giac/giacwasm.js "$URL"
if echo "$SHA  vendor/giac/giacwasm.js" | shasum -a 256 -c - >/dev/null 2>&1; then
  echo "Giac fetched and verified (vendor/giac/giacwasm.js)"
else
  echo "WARNING: upstream giacwasm.js changed (checksum differs). Run the CAS tests before relying on it." >&2
fi
