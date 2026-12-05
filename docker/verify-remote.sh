#!/usr/bin/env bash
# Read-only: fetch raw manifest bytes as an anonymous consumer, by tag then digest.
set -euo pipefail
repo=$1 tag=$2 expected_id=$3
[[ $repo =~ ^docker\.io/[a-z0-9]+/[a-z0-9][a-z0-9._-]*$ && $tag =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
[[ $expected_id =~ ^sha256:[a-f0-9]{64}$ ]]
tmp=$(mktemp -d)
trap 'rm -r -- "$tmp"' EXIT
export DOCKER_CONFIG="$tmp/anonymous"
mkdir -m 700 -- "$DOCKER_CONFIG"
# A nonmatching entry prevents Docker from auto-discovering native credential stores.
printf '%s\n' '{"auths":{"unused.invalid":{}}}' > "$DOCKER_CONFIG/config.json"
docker buildx imagetools inspect --raw "$repo:$tag" > "$tmp/tag"
if [[ $(jq -er '.config.digest' "$tmp/tag") != "$expected_id" ]]; then
  echo 'Public manifest does not contain the smoked image config' >&2; exit 1
fi
sum=$(sha256sum "$tmp/tag" | cut -d' ' -f1)
ref="$repo@sha256:$sum"
docker buildx imagetools inspect --raw "$ref" > "$tmp/digest"
cmp --silent "$tmp/tag" "$tmp/digest" || { echo 'Public digest readback mismatch' >&2; exit 1; }
printf -- '- %s:%s → %s (smoked config %s)\n' "$repo" "$tag" "$ref" "$expected_id"
