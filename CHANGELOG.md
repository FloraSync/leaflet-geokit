# Changelog

## 0.12.0 - 2026-12-05

- Add opt-in place search to `<leaflet-geokit>`. The host supplies a provider or Nominatim-compatible endpoint. Selecting a result centers the map; only the separate **Add to map** action imports geometry. No search request is sent on load or while typing.
- Support React 19 alongside React 18.3.1 for both optional React wrappers. The development runtime and types now use React 19.
- Keep Preact optional and exclude only the Preact 10 releases affected by [GHSA-36hm-qxxp-pg3m](https://github.com/advisories/GHSA-36hm-qxxp-pg3m) from the [wrapper peer range](docs/shims/preact.md#install).

## 0.11.1 - 2026-12-04

- Require MapLibre GL JS 5.24.1 or later within v5 for the optional PMTiles renderer. If your app pins 5.24.0, upgrade it alongside GeoKit. Apps using only the core map do not need to install MapLibre.
- Fix bundled maps failing on startup when Leaflet.draw's event API was missing from the module wrapper. Loading a single saved point now keeps the current zoom instead of fitting a zero-area extent.
- Update the locked build and test dependencies to address the Vite, Vitest, happy-dom and source-map advisories. Browser CI and release checks now use the same supported Ubuntu image and fail on browser errors.

## 0.11.0 - 2026-10-11

- Add the optional `@florasync/leaflet-geokit/pmtiles` entrypoint with a concrete MapLibre basemap adapter, explicit shared protocol lifecycle, required attribution, and safe renderer teardown and raster fallback.
- Keep MapLibre and PMTiles optional and external to the default bundles; ship the dedicated entrypoint, declarations, and adoption guide.
- Verify real PMTiles archive ranges, cross-origin delivery, WebGL pixels, drawing, basemap swaps, simultaneous maps, and failure recovery in Chromium, with dedicated release gates.

## 0.10.0 - 2026-10-04

- Refresh compatible locked build/test dependencies, including patched Vite, Vitest, Happy DOM, Rollup, and glob tooling; upgrade `lint-staged` to 16.4.0 so hook globs no longer traverse the vulnerable `braces` chain. Production dependency audit remains clear; six development-only audit entries remain aliases of the unpatched `braces` advisory through build-only `tsc-alias`.
- Stop GeoJSON processing immediately after JSON preflight rejects cyclic or excessively nested input, preventing repeated geometry traversal of rejected graphs.

## 0.9.0 - 2026-10-02

- Added host-controlled toolbar capabilities, lifecycle events, keyboard accessibility, responsive layout, and extensible styling for polished custom map controls.
- Added named layer registration, visibility and style management, provider adapters, and a layer-manager harness for application-owned layer workflows.
- Added GeoJSON validation and transformation pipelines, snapping and measurement primitives, grower-oriented geometry utilities, and public type coverage for the new APIs.
- Hardened pointer-driven feature movement and expanded unit and Playwright coverage across tool activation, touch geometry, accessibility, providers, layers, snapping, and consumer-facing contracts.
- Documented the new toolbar, layer, provider, GeoJSON, geometry, snapping, measurement, and Google Maps adapter surfaces.

## 0.8.3 - 2026-08-28

- Upgraded `uuid` to a patched release so consumer audits no longer inherit GHSA-w5hq-g745-h8pq through GeoKit.
- Hardened managed toolbar styling so branded `<button>` controls receive the same polished FloraSync treatment as Leaflet's default anchor controls.
- Added CSS-level hiding for duplicate default Leaflet.draw/ruler toolbars whenever managed toolbar groups are active.

## 0.8.2 - 2026-08-24

- Added `save` as a first-class custom toolbar tool; activating it emits `leaflet-draw:export` with the current editable GeoJSON so host apps can persist map geometry from branded controls.
- Custom `toolbarGroups` now hide duplicate built-in Leaflet.draw/ruler toolbars by default, with per-group `hideDefaultToolbar: false` escape hatch.
- Replaced text fallback glyphs in custom toolbar groups with built-in SVG icons for every supported tool so incomplete host configs still render usable controls.
- Updated the irrigation draw harness and E2E coverage to prove custom draw/select/save controls work without duplicate default toolbars.

## 0.8.1 - 2026-07-15

- Added `toolbarGroups` / `toolbar-groups` for multiple independent map toolbar groups with Leaflet-like corner placement.
- Expanded `toolButtonConfig` / `tool-button-config` with stable `data-geokit-tool` hooks plus custom icons, labels, theme classes, icon renderers, and popover guidance for draw/edit/select/layer-style workflows.
- Added `activateTool(...)` / `deactivateTool(...)` plus public tool trigger events so outside DOM controls can enter and leave draw mode without private Leaflet internals; `triggerTool(...)` remains as a back-compat activation alias.
- Documented the public marker icon customization API in `README.md`, including HTML attributes, `markerIconConfig` precedence, non-fatal fallback behavior, and icon asset guidance for package consumers.
- Added `icon-customization.html` to the multi-page harness with deterministic local tiles, a default marker reference map, and a custom SVG marker comparison map.
- Added focused Playwright visual coverage for icon customization so missing assets, hidden icons, draw-marker regressions, and default-icon fallbacks fail in headless Chromium.
- Added `irrigation-draw-mode.html` and focused Playwright coverage for external panel activation and secondary toolbar polygon drawing.
- Rewrote emitted declaration imports during packaging so consumer entrypoints no longer leak internal `@src/*` aliases.
- Added optional Spec Kitty bootstrap scaffolding via [`.kittify/README.md`](.kittify/README.md) for future spec-driven workflows.
- Added non-blocking Spec Kitty helper scripts in [`package.json`](package.json) (`spec-kitty:init`, `spec-kitty:doctor`) with no impact on existing CI/release steps.
- Updated [`.gitignore`](.gitignore) to exclude Spec Kitty/agent runtime state while keeping source artifacts commit-friendly.

## 0.8.0 - 2026-04-11

- Added `draw-move` support to all dev harness variants so the Move/Translate toolbar tool is visible in Bundled WC, External WC, React, React (Bundled), Preact, and Preact (Bundled) demos.
- Improved Move tool drag stability by anchoring translation to the initial drag-start pointer location, reducing jitter while repositioning GeoJSON features.
- Kept Move confirmation workflow (`Save`/`Cancel`) and ensured docs/examples now include `draw-move` in supported draw attributes.
- Expanded move-related test coverage for draw option wiring in `MapController`.

## 0.4.0

- Added multi-page dev harness for live prototyping across all integration variants (Bundled WC, External WC, Preact, React).
- Added navigation menu to dev harness for easy switching between test scenarios.
- Improved dev harness UI with consistent geocoder, GeoJSON panel, and toast notifications across all pages.
- Added `rollup-plugin-visualizer` for bundle analysis across all entrypoints.
- Updated dependencies (Playwright, Preact, React).
- Reduced package size to ~130kb rendered (still requires leaflet and leaflet-draw as peer dependencies).

## 0.3.0

- Added first-class Preact wrapper entrypoints: `@florasync/leaflet-geokit/preact` and `@florasync/leaflet-geokit/preact-bundled`.
- Added first-class React wrapper entrypoints: `@florasync/leaflet-geokit/react` and `@florasync/leaflet-geokit/react-bundled`.
- Added real external entrypoint export: `@florasync/leaflet-geokit/external`.
- Added dedicated external build artifact (`dist/leaflet-geokit.external.es.js`) with Leaflet stack externalized.
- External mode now hard-falls back to bundled Leaflet/Draw when requested external Draw APIs are incomplete.
- Django shim no longer auto-initializes; consumers must call `window.GeoKitDjango.init(...)` explicitly.
- Added `elementAttributes` option to `initDjangoGeokit` for programmatic attribute overrides (takes precedence over textarea data attributes).
- Corrected framework wrapper naming: removed mistaken React-named Preact wrapper entrypoints.

## 0.2.0

- Added thin Django shim layer for easy integration in Django templates without build tooling.
- Added `initDjangoGeokit` helper to initialize GeoKit on a textarea with data attributes for configuration.
- Added `django` export entrypoint for the Django shim.

## 0.1.0

- Initial release.
