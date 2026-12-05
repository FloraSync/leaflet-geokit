#!/bin/sh
# Streamed into the built image. No checkout, daemon socket or release credentials.
set -eu
image=$1
digest=$2
[ "$(id -un)" = node ]
[ "$(node -p 'process.versions.node.split(".")[0]')" = 24 ]
export HOME=/tmp
npm --version
git --version
bash --version >/dev/null

case "$image" in
  ci|publisher)
    [ "$PWD" = /app ]
    entry="/usr/local/bin/$image-entry.sh"
    [ -x "$entry" ]
    printf '%s  %s\n' "$digest" "$entry" | sha256sum -c -
    bash -n "$entry"
    ;;
  devcontainer)
    [ "$PWD" = /workspace ]
    [ "$(stat -c %U .)" = node ]
    ssh -V
    curl --version >/dev/null
    ;;
  *) exit 2 ;;
esac

case "$image" in
  devcontainer|publisher)
    gh --version
    jq --version
    ;;
  ci)
    # Exercise the real CI driver with real npm, no dependencies or project hooks.
    work=$(mktemp -d)
    cd "$work"
    if "$entry" >missing.log 2>&1; then exit 1; fi
    grep -F 'package.json not found' missing.log
    cat >package.json <<'JSON'
{"name":"image-smoke","version":"1.0.0","scripts":{
  "typecheck":"echo typecheck >> receipt", "prettier:check":"echo prettier >> receipt",
  "lint":"echo lint >> receipt", "test:unit":"echo unit >> receipt"}}
JSON
    export npm_config_offline=true npm_config_audit=false npm_config_fund=false
    npm install --package-lock-only --ignore-scripts
    "$entry"
    printf '%s\n' typecheck prettier lint unit >expected
    diff expected receipt
    ;;
esac
printf 'PASS %s: user=%s node=%s\n' "$image" "$(id -un)" "$(node -v)"
