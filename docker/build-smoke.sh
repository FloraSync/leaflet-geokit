#!/usr/bin/env bash
# Shared PR/release build: only Dockerfile + its COPY inputs enter the context.
set -euo pipefail
image=$1 file=$2 entry=$3 tag=$4
inputs=("$file")
digest=''
if [[ -n "$entry" ]]; then inputs+=("$entry"); fi
for path in "${inputs[@]}" docker/verify-smoke.sh; do
  [[ -f "$path" && $(realpath --relative-to=. -- "$path") == "$path" ]]
done
if [[ -n "$entry" ]]; then digest=$(sha256sum "$entry" | cut -d' ' -f1); fi
tar -cf - -- "${inputs[@]}" | docker build --platform linux/amd64 --provenance=false -f "$file" -t "$tag" -

run=(docker run -i --rm --pull=never --network none --read-only --cap-drop ALL
     --security-opt no-new-privileges --pids-limit 64 --tmpfs /tmp:rw,nosuid,nodev,size=64m)
if [[ -n "$entry" ]]; then
  expected="[\"/usr/local/bin/${entry##*/}\"]"
  # Inspect the configured entry, but never launch the interactive publisher.
  run+=(--user node --entrypoint /bin/sh "$tag")
else
  expected='["docker-entrypoint.sh"]'
  run+=("$tag" /bin/sh)
fi
[[ $(docker image inspect -f '{{json .Config.Entrypoint}}' "$tag") == "$expected" ]]
"${run[@]}" -eu -s -- "$image" "$digest" < docker/verify-smoke.sh
