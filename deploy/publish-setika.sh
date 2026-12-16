#!/bin/sh
# Publish a Setika web build (SkoleCAS: pnpm -C ui build:web) to https://cas.lektorseland.no/app/, from the Mac:
#   sh deploy/publish-setika.sh [path/to/ui/dist-web]      (default ~/ATSeland/SkoleCAS/ui/dist-web)
#   sh deploy/publish-setika.sh --rollback                  (back to the release before the current one)
#
# Each build is uploaded whole to /srv/setika/releases/<time>-<commit> on the server; /srv/setika/app is a symlink to
# one release and is switched in one rename, so a visitor never gets a new page with an old engine. The three newest
# releases are kept. Caddy (deploy/Caddyfile) serves /app/ with the headers the app needs; this script refuses to
# publish when the CSP there differs from the app's own (SkoleCAS src-tauri/tauri.conf.json), and afterwards checks from
# the outside that the page answers with cross-origin isolation and that the engine served is the one uploaded. If that
# check fails, the symlink goes back to the previous release.
set -eu

host="${SETIKA_HOST:-vps}"
url="${SETIKA_URL:-https://cas.lektorseland.no/app/}"
root="${SETIKA_ROOT:-/srv/setika}"
here="$(cd "$(dirname "$0")" && pwd)"

die() { echo "publish-setika: $*" >&2; exit 1; }

# Points /srv/setika/app at releases/$1 in one rename.
switch_to() {
  ssh "$host" "cd $root && ln -sfn 'releases/$1' app.new && mv -T app.new app"
}

current() { ssh "$host" "readlink $root/app 2>/dev/null | sed 's#^releases/##'" || true; }

if [ "${1:-}" = "--rollback" ]; then
  now="$(current)"
  [ -n "$now" ] || die "no release is published"
  previous="$(ssh "$host" "ls -1 $root/releases | sort | grep -B1 -x '$now' | head -n 1")"
  [ -n "$previous" ] && [ "$previous" != "$now" ] || die "no release before $now"
  switch_to "$previous"
  echo "publish-setika: $url now serves $previous (was $now)"
  exit 0
fi

dist="$(cd "${1:-$HOME/ATSeland/SkoleCAS/ui/dist-web}" && pwd)" || die "no such build folder"
wasm="$dist/engine/skolecas_web_bg.wasm"
[ -f "$dist/index.html" ] && [ -f "$wasm" ] || die "$dist is not a web build (index.html and engine/ are missing)"

# The CSP Caddy sends must be the app's own.
conf="$dist/../../src-tauri/tauri.conf.json"
[ -f "$conf" ] || die "cannot find tauri.conf.json next to the build ($conf) to check the CSP against"
want="$(node -e 'console.log(require(process.argv[1]).app.security.csp)' "$conf")"
grep -Fq "Content-Security-Policy \"$want\"" "$here/Caddyfile" \
  || die "the CSP in deploy/Caddyfile differs from the app's ($want); update the Caddyfile and deploy it first"

commit="$(git -C "$dist" rev-parse --short HEAD 2>/dev/null || echo unknown)"
dirty="$(git -C "$dist" status --porcelain 2>/dev/null | head -n 1)"
[ -z "$dirty" ] || echo "publish-setika: warning: the SkoleCAS checkout has uncommitted changes" >&2
release="$(date -u +%Y%m%d-%H%M%S)-$commit"
previous="$(current)"

ssh "$host" "mkdir -p $root/releases"
link=""
[ -n "$previous" ] && link="--link-dest=$root/releases/$previous/"
# shellcheck disable=SC2086
rsync -a --delete $link "$dist/" "$host:$root/releases/$release/"
# macOS' rsync (openrsync) has no --chmod: readable by Caddy, writable by root only.
ssh "$host" "chown -R 0:0 $root/releases/$release && chmod -R u=rwX,go=rX $root/releases/$release"
switch_to "$release"
echo "publish-setika: switched to $release"

# Check from the outside, as a browser would get it.
fail() {
  echo "publish-setika: check failed: $*" >&2
  if [ -n "$previous" ]; then switch_to "$previous" && echo "publish-setika: rolled back to $previous" >&2; fi
  exit 1
}
headers="$(curl -sS -D - -o /dev/null "$url")" || fail "no answer from $url"
echo "$headers" | head -n 1 | grep -q " 200" || fail "$url did not answer 200"
echo "$headers" | grep -qi '^cross-origin-opener-policy: same-origin' || fail "no Cross-Origin-Opener-Policy"
echo "$headers" | grep -qi '^cross-origin-embedder-policy: require-corp' || fail "no Cross-Origin-Embedder-Policy"
served="$(curl -sS "${url}engine/skolecas_web_bg.wasm" | shasum -a 256 | cut -d' ' -f1)"
[ "$served" = "$(shasum -a 256 < "$wasm" | cut -d' ' -f1)" ] || fail "the engine served is not the one uploaded"

ssh "$host" "cd $root/releases && ls -1 | sort | head -n -3 | while read -r old; do [ \"\$old\" = '$release' ] || rm -rf -- \"\$old\"; done"
echo "publish-setika: $url serves $release"
