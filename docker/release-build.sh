#!/usr/bin/env bash
# Run only on a reviewed checkout. No login, remote tag, push, socket mount or repo mount.
set -euo pipefail
[[ $CANDIDATE_SHA =~ ^[0-9a-f]{40}$ ]]
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
printf '%s\n' '{"auths":{"unused.invalid":{}}}' > "$DOCKER_CONFIG/config.json"
built=()
cleanup() {
  for tag in "${built[@]}"; do docker image rm "$tag" >/dev/null 2>&1 || :; done
  rm -r -- "$DOCKER_CONFIG"
}
trap cleanup EXIT
build() {
  local tag="localhost/geokit-release-$1:$CANDIDATE_SHA"
  if docker image inspect "$tag" >/dev/null 2>&1; then echo 'local tag in use' >&2; exit 1; fi
  built+=("$tag")
  bash docker/build-smoke.sh "$1" "$2" "$3" "$tag"
}
build ci docker/Dockerfile.CI scripts/ci-entry.sh
build devcontainer docker/Dockerfile.devcontainer ''
build publisher docker/Dockerfile.publisher scripts/publisher-entry.sh
[[ ! -e $RUNNER_TEMP/images.tar ]]
docker image save -o "$RUNNER_TEMP/images.tar" "${built[@]}"
sha256sum "$RUNNER_TEMP/images.tar"
