# Contributing to @florasync/leaflet-geokit

Welcome! This doc captures how to keep the momentum going—with kindness, clarity, and a high bar for quality.

## Good Vibes Policy

- Be kind, constructive, and curious. We only accept good vibes.
- Prefer suggestions with rationale over drive-by critiques.
- Assume positive intent; ask questions before conclusions.

## Environment

- Node: 22 LTS or 24.x recommended (engines: >=20). Avoid 23.x (npm 11 quirks).
- Package manager: npm (with a local `.npmrc` already checked in).

Dev container

- A VS Code Dev Container is available at [.devcontainer/devcontainer.json](.devcontainer/devcontainer.json) using [docker/Dockerfile.devcontainer](docker/Dockerfile.devcontainer).
- On first open, it runs [`.devcontainer/setup-from-env.sh`](.devcontainer/setup-from-env.sh) which can read `.env` to set git identity, HTTPS origin, GitHub PAT, and npm token.
- It’s intentionally light: no automated push/publish; you run `git push` and `npm publish` manually as needed. Use the publisher sidecar for release automation.

### Verify the Docker images without publishing

The **Verify Docker images** check builds all three images for relevant pull requests or a manual run. Each build receives a tar context containing its `docker/Dockerfile.*` and only its `COPY` input: `scripts/ci-entry.sh` for CI, `scripts/publisher-entry.sh` for the publisher, and no script for the devcontainer. The devcontainer's post-create setup runs in a mounted checkout, not during image build or smoke.

From a **reviewed local checkout** on Linux (Python 3 with PyYAML; Docker with BuildKit for the second command):

```sh
python3 tests/test_docker_verify.py -v                       # check trigger paths, matrix and permissions
GEOKIT_TEST_IMAGES=1 python3 tests/test_docker_verify.py -v  # also execute the workflow's build/smoke step
```

Builds may download public Node base images and OS packages. Smokes run as `node`, offline, without a checkout or Docker socket mounted. CI uses a dependency-free fixture; the publisher script is checked for content, executable mode and shell syntax, **never run**. The local test uses temporary `localhost/` tags and removes them; Docker may retain build cache. Do not run an unreviewed workflow against a workstation daemon.

[Issue #20](https://github.com/FloraSync/leaflet-geokit/issues/20) remains open. Docker Hub is the intended registry, but neither its namespace nor a release gate is approved. This check has no login, publication step or release hook. A proposed separate gate would require an approved package version and its verified release-candidate commit before publishing images; passing this check is not that approval.

## Getting Started

- Install: `npm install`
- Dev harness: `npm run dev` then open the page Vite prints. This launches the multi-page harness where you can test standard, external, Preact, and React variants.
- Unit tests: `npm run test:unit`
- Type check: `npm run typecheck`
- Lint/format: `npm run lint` and `npm run format`

## Testing & Coverage

- Unit tests live under `tests/` and run in happy-dom.
- Target coverage: ≥ 70% (configured in `vitest.config.ts`).
- Add focused tests for:
  - utils/geojson: bbox, expansion, coordinate walking
  - FeatureStore: ID behavior, bounds, snapshots
  - Component API: delegation to controller, event hooks (`leaflet-draw:*`)
  - Regressions: drawing behavior such as the “3rd click closes polygon” fix

Tip: prefer small, deterministic tests over broad flake-prone scenarios. For browser flows, add Playwright e2e sparingly.

## Code Style & Principles

- TypeScript strict, no `any` unless isolated at boundaries.
- Keep dependencies light; avoid heavy new libraries.
- Solve root causes, not symptoms.
- Prefer small, composable utilities over large god functions.
- Favor progressive enhancement (e.g., optional features behind event hooks).

## Public API

- Treat `src/types/public.ts` and custom element events as a stable contract.
- Additive changes are fine; breaking changes require a migration note in README.
- When adding a method or event:
  - Update types, component, controller, and README.
  - Add a unit test exercising the new surface.

## Commit & PR Guidelines

- Clear, imperative commit messages (e.g., "add ingest hook to flatten Multi\*").
- PRs should include: summary, rationale, screenshots/recordings if UI-visible, and test notes.
- Keep PRs focused; avoid drive-by refactors unless they’re tiny and obviously safe.

## Performance & UX Guardrails

- Large GeoJSON: avoid O(n²) operations; consider batching and lightweight rendering.
- Accessibility: keep keyboard affordances (we added Ctrl/Cmd+S and Ctrl/Cmd+O) and ARIA roles/toasts informative.
- Shadow DOM: be mindful of event retargeting; where necessary, use robust patches like our polygon-finish helper.

## Security & Safety

- Never `eval` or execute untrusted code.
- Validate uploaded files; we already gate GeoJSON parsing and geometry validity.

## Notes for Future You (Next Epic Session)

- Consider an option to re-merge split Multi\* features on export (opt-in), while keeping editability.
- Add drag-and-drop upload and an optional “replace vs add” persisted setting.
- Add Playwright e2e for: draw 3+ points without finishing; finish on first-vertex click; vertex delete context menu.
- Consider i18n hooks for geocoder/toasts.
- Optionally expose a flag to disable polygon area tooltips.

Thanks again—your energy and care keep this fun and excellent. Chef’s kiss.
