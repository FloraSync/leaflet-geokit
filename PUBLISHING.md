# Publishing to npm (Quick Path)

This project is set up to publish a ready‑to‑use bundle and TypeScript types.

## 0) Prereqs

- An npm account with 2FA (recommended)
- Node 22 LTS or 24.x
- You own/control the target package name (e.g., `@florasync/leaflet-geokit`).

## 1) Update package.json fields

- `name`: the npm package name you want to publish under.
- `version`: bump semver as needed (start with 0.1.0 and iterate).
- `author`: your name or org.
- Optionally add:
  - `repository`: "github:user/repo"
  - `bugs`: { "url": "https://github.com/user/repo/issues" }
  - `homepage`: "https://github.com/user/repo#readme"

Tip: This project already includes `exports`, `types`, and `files` pointing at the `dist/` artifacts.

## 2) Verify build and contents

```bash
npm ci
npm run typecheck
npm run test:unit
npm run build
npm run pack:dry   # shows what will be published
```

You should see:

- `dist/leaflet-geokit.es.js`
- `dist/leaflet-geokit.umd.js`
- `dist/types/**/*.d.ts`
- `README.md`

## 3) Publish

```bash
npm login
npm publish --access public
```

For scoped packages (e.g., `@florasync/leaflet-geokit`), `--access public` is required the first time.

## Release branch pipeline

- `develop` is the release-candidate lane. Push or merge candidate work there first.
- `Release Candidate` (`.github/workflows/release-candidate.yml`) runs `npm run release:dry` and Playwright E2E checks through `playwright.release.config.ts` on `develop` pushes, relevant PRs, and manual dispatch.
- On a successful `develop` push run, the workflow fast-forwards `main` to the same `develop` tip after verifying `main` is an ancestor of `develop`.
- Do not publish from `develop`.
- `Publish (npm)` (`.github/workflows/npm-publish.yml`) is manual-only and must be dispatched on `main` after the candidate is accepted.

## Optional: Publish via GitHub Actions (manual main only)

- Configure a GitHub Actions trusted publisher in the npm package settings: organization `FloraSync`, repository `leaflet-geokit`, workflow filename `npm-publish.yml`, environment blank. Allow direct `npm publish`.
- Publishing uses OIDC on a GitHub-hosted runner with `id-token: write`, Node 24, and npm 11.5.1 or newer. No `NPM_TOKEN` secret is required.
- Supply the successful `develop` candidate run ID, full candidate SHA, and approved tarball SHA-256 when dispatching. The workflow publishes those exact tested bytes and verifies the registry digest before tagging.
- After a successful OIDC publish, revoke unused publishing tokens and enable “Require two-factor authentication and disallow tokens” in npm package settings. Check for other token consumers before revoking shared credentials.
- Troubleshooting: publisher fields are case-sensitive; `npm whoami` and dry runs do not verify OIDC publishing. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers).
- Run the `Publish (npm)` workflow (`.github/workflows/npm-publish.yml`) on the `main` branch.
- The workflow validates the package, publishes the existing `package.json` version to npm, then pushes the matching `v<version>` tag back to `main`.

## 4) Verify install as a consumer

In a fresh project or codesandbox:

```ts
import "@florasync/leaflet-geokit";

// Then use the custom element in HTML
// <leaflet-geokit ...></leaflet-geokit>
```

## Notes

- The bundle intentionally includes Leaflet + Leaflet.draw to simplify usage.
- Types are emitted under `dist/types` and exposed via the `types` and `exports` entries.
- `prepack` runs `npm run build` automatically before `npm publish`.

---

## Release the Docker Hub tooling images (separate from npm)

Nothing on PRs, pushes, or tag creation publishes an image. Only **Publish Docker tooling images** (`docker-publish.yml`) can request this release. It publishes `linux/amd64` CI, devcontainer and publisher images under the Git version tag only; it never creates repositories, tags Git, publishes npm, or updates `latest`.

**One-time owner setup — leave unconfigured until the destination is approved:**

1. Confirm **three dedicated public Docker Hub repositories** in one approved namespace and their role mapping. Pre-create them. In each repository's **Settings → Tag mutability**, enforce immutable tags with the all-tags rule `.*`. The workflow requires the public Hub API to report `immutable_tags_settings: {enabled: true, rules: [".*"]}`; if the UI's “All tags” setting doesn't report that rule, use the explicit `.*` rule. Existing version tags, private/missing repositories, mutable tags and inconclusive Hub responses block the entire push.
2. In GitHub **Settings → Secrets and variables → Actions → Variables**, set `DOCKERHUB_CI_REPOSITORY`, `DOCKERHUB_DEVCONTAINER_REPOSITORY` and `DOCKERHUB_PUBLISHER_REPOSITORY` to those exact `namespace/repository` names (no host, tag or digest). Set `DOCKERHUB_USERNAME` to the non-secret Docker login identity (organization name for an organization access token). No dispatch input chooses a destination.
3. Protect `main`, restrict creation/update/deletion of release `v*` Git tags to release maintainers, and require review of workflow and `docker/` changes. In **Settings → Environments → `dockerhub-release`**, set **Selected branches and tags** to exactly the branch `main` (no tags), require release-maintainer reviewers, **prevent self-review**, and disable administrator bypass. Only there, under **Environment secrets**, store the approved `GEOKIT_DOCKERHUB_RELEASE_TOKEN`. Use an expiring automation identity/token restricted to pull/push on those three repositories, no delete/admin rights. Do not put this secret at repository/organization scope, in `.env`, in inputs, or in chat.

**Per release:**

1. Wait for the successful **Release Candidate** `develop` push run including validation and promotion. Obtain its run ID and full lowercase SHA. The workflow checks that the existing Git `vMAJOR.MINOR.PATCH` tag resolves to that exact commit, that the version matches `package.json`, and that `main` still points to the commit. It does not create or move the Git tag, or verify Git tag immutability. Docker Hub enforces immutability of the published image tags.
2. A repository **maintain/admin** user selects **Actions → Publish Docker tooling images → Run workflow → main**, supplies `version_tag`, `candidate_sha` and `candidate_run_id`, and leaves **publish** unchecked for a dry run. This validates the release and builds/smokes/saves all three images without Docker Hub credentials, a push, or a GitHub artifact upload. It does not validate remote Hub settings. For local rehearsal on a reviewed checkout with Python 3.11+, PyYAML and Docker: `GEOKIT_TEST_RELEASE=1 python3 -B tests/test_docker_publish.py -v` (GitHub metadata is a fixture; Docker build/smoke/archive/load is real).
3. When authorized, start a **new dispatch** with the same release inputs and **publish** checked. Before approving the environment, a different reviewer checks that run's commit, three destinations, smokes and archive SHA-256 in the build summary. The publish job loads only the checksum-verified archive and rechecks the release and approval. For each destination it checks public repository metadata and the immutability rule on `hub.docker.com`, then requests an anonymous token from `auth.docker.io` scoped only to `repository:namespace/repository:pull`. Only a manifest `404` with the registry error `MANIFEST_UNKNOWN` from `registry-1.docker.io` proves the version tag is absent. All three destinations must pass before Docker login or the first push. The artifact expires in two days; a rerun is not an approval.
4. Save the run URL and **all three** verified `docker.io/namespace/repository@sha256:…` references from the publish summary. Each is the digest of the raw public single-platform manifest (not the archive checksum or image config ID). From an anonymous Docker config, repeat for each returned digest:

   ```bash
   # Supply the exact digest reference and smoked config ID from the run summary.
   set -eu
   config=$(mktemp -d)
   printf '%s\n' '{"auths":{"unused.invalid":{}}}' > "$config/config.json"
   DOCKER_CONFIG="$config" docker pull --platform linux/amd64 "$digest_reference"
   test "$(DOCKER_CONFIG="$config" docker image inspect --format '{{.Id}}' "$digest_reference")" = "$smoked_config_id"
   rm -r -- "$config"
   ```

A three-repository push is not atomic. On a partial failure, stop; independently inspect existing version tags by digest, preserve receipts, and escalate for an approved recovery/version. Do **not** delete, overwrite, retry blindly or retag `latest`. Keep #20 open until the three public digests are verified.

## Optional: Publish via Docker sidecar

Build the publisher image once:

```bash
docker build -f docker/Dockerfile.publisher -t leaflet-geokit-publisher .
```

Run it with the repo mounted (interactive prompts included):

```bash
docker run -it --rm -v "$PWD":/app leaflet-geokit-publisher
```

This will:

- Prompt for git identity
- Offer to reset origin explicitly to HTTPS (e.g., https://github.com/owner/repo.git)
- GitHub auth options:
  - GitHub CLI (device/web flow): `gh auth login -p https`
  - Manual PAT entry (stored only inside the container)
- npm token configuration (recommended)
- Option to push to GitHub first (with an option to bypass Husky hooks for that push)
- Option to publish to npm after a successful push

---

## Dev Container vs Publisher Sidecar

These images are similar on purpose, but they serve different moments in your workflow:

- Dev Container: [docker/Dockerfile.devcontainer](docker/Dockerfile.devcontainer)
  - Goal: active development inside VS Code/Dev Containers.
  - Loads `.env` via [`.devcontainer/setup-from-env.sh`](.devcontainer/setup-from-env.sh) to configure git identity, HTTPS origin, GitHub PAT (optional), and npm token.
  - No automation: does not run tests/push/publish for you. Use normal commands (`git push`, `npm publish`) when you’re ready.

- Publisher Sidecar: [docker/Dockerfile.publisher](docker/Dockerfile.publisher)
  - Goal: release prep and publishing (interactive or env‑driven non‑interactive).
  - Loads `.env` and provides prompts with sane defaults; runs typecheck/tests/build/pack; can push first (optionally bypassing Husky) and then publish.
  - Best for consistent releases; non‑interactive toggles let you “set it and forget it”.
- Reads .env if present (see .env.example) and uses those as defaults in the prompts.

### Non-interactive toggles via .env

You can set the following to streamline runs:

- `PUBLISHER_SKIP_TESTS=1` — skip typecheck + unit tests inside the container
- `PUBLISH=1` — auto-confirm npm publish
- `PUSH=1` — auto-confirm git push
- `PUBLISHER_COMMIT_MSG="chore: release"` — commit message used if pushing
- `PUBLISHER_BYPASS_HUSKY=1` — bypasses Husky hooks on git push (sets HUSKY=0)
- `PUBLISHER_CONFIGURE_NPM=1` — auto-configure npm auth (uses `NPM_TOKEN`)
- `PUBLISHER_UPDATE_PKG=1` — auto-run the package.json name/author update step, prefilled from `PUBLISHER_PACKAGE_NAME` / `PUBLISHER_PACKAGE_AUTHOR`
- Optionally update package.json name/author
- Install deps, typecheck, run unit tests, build, and pack dry-run
- Optionally publish to npm and push to GitHub
