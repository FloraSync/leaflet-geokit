# Leaflet 2 compatibility probe — issue [#13](https://github.com/FloraSync/leaflet-geokit/issues/13)

**Keep GeoKit's drawing renderer on 1.9.4.** Leaflet 2 can render a separate map on demand. It cannot replace Leaflet under the current Draw plugin; a working GeoKit toolbar after v2 injection can actually be running v1.

## Pins and scope

The [public issue](https://api.github.com/repos/FloraSync/leaflet-geokit/issues/13) asks what breaks, whether v2 can be optional and how to handle an existing `window.L`. At inspection (2026-12-05) it was open, with no substantive acceptance checklist. The [npm registry](https://registry.npmjs.org/-/package/leaflet/dist-tags) reported `latest=1.9.4`, `alpha=2.0.0-alpha.1`, `beta=2.0.0-beta.6`. Use the newest published v2 prerelease, [v2.0.0-beta.6](https://github.com/Leaflet/Leaflet/releases/tag/v2.0.0-beta.6), not a floating tag or hypothetical stable `2.0.0`. The lock installs it **alongside** 1.9.4 as `leaflet-v2`, only inside this private example.

The tests use unmodified distribution bytes for Leaflet, Leaflet.Draw 1.0.4, leaflet-ruler 1.0.0 and **published** GeoKit 0.11.1 (`.` and `/external`). Both GeoKit bundles' source maps contained 33 `../src/*.ts` entries (including nested paths); all 33 in each matched checkout `85c19d8`. No root install/build, source alias, mock Draw API, or renderer change.

## Reproduce

From the repository root, with Node 22+, npm, and locally installed Google Chrome (the probe's lockfile includes a dependency that requires Node 22 or newer):

```sh
cd examples/leaflet-v2-probe
npm ci --ignore-scripts --no-audit --no-fund
npm test
```

`verify.mjs` runs Node's test runner and locked Playwright against sandboxed Chromium (`chrome` channel by default; `CHROME_CHANNEL=chromium` selects a locally installed Playwright Chromium). It fulfills allowlisted page requests from disk before navigation, including every tile (`tile.svg`); other requests are aborted **and fail the test**. No listener or public tile service is needed. Dependency installation requires registry access or a populated npm cache.

For manual use, from the same directory run `python3 -m http.server --bind 127.0.0.1 8000` and open `http://127.0.0.1:8000/index.html`. Draw on the host map, load/remove the v2 panel, then draw again. `map.html?engine=v1` is the constructor-based control. Both pages use the local fixture, not a basemap provider.

## Chromium evidence

Verified with Node 26.12.1, npm 12.2.2, Playwright Core 1.58.2, Chrome 158.0.8127.107: **9 passed, 0 failed**. Expected incompatibilities have assertions; those tests passing does **not** mean v2 drawing works.

| Experiment                                                             | Observed result                                                                                                                                                                                                                                                |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Basic map, 1.9.4 and beta.6 native ESM                                 | **Pass on both:** `new Map`, `new TileLayer`, `new GeoJSON`; loaded 256px fixture tiles, visible SVG polygon, zoom button changed 4 → 5. Neither ESM distribution installed `window.L`.                                                                        |
| GeoKit `/external`, v1 classic host                                    | **Pass:** the actual Draw and ruler controls registered. Clicking the Draw marker tool and map exported one finite GeoJSON Point. The test-only ESM bridge exposes the existing v1 object's named bindings to the external bundle; it does not implement them. |
| GeoKit `/external`, v2 ESM, no global                                  | **Fail before custom-element registration:** `ReferenceError: L is not defined` evaluating Draw. Direct import of Draw rejected with the same error.                                                                                                           |
| Same v2 ESM imports plus the official v2 global distribution           | **Fail:** `TypeError: L.Handler.extend is not a function`. Draw partially wrote `L.drawVersion = "1.0.4"` but did not register `L.Control.Draw`. Supplying a global is not a port.                                                                             |
| Explicit v2 `leafletInstance` + `useExternalLeaflet` on bundled GeoKit | **Not v2:** the element was ready and drew, but a real v1 map init hook captured the instance: `instanceof host.Map`, not `candidate.Map`. The resolver rejected v2 without Draw and selected the valid v1 global.                                             |
| Preload v2 global, then import bundled GeoKit in the same document     | **Collision:** `window.L` changed identity and version from beta.6 to 1.9.4. Shadow DOM does not isolate module side effects.                                                                                                                                  |
| v1 GeoKit host + opt-in v2 iframe                                      | **Pass:** no v2 asset on default load. The child loaded, was removed and reloaded with its own registry and no global `L`; the parent's original `L` survived and its toolbar still drew a Point.                                                              |

## Decision and limits

The inverse placement also worked: with an existing v2 global and map in the parent, a bundled v1 GeoKit iframe drew and exported a Point. After removal, the parent's `L` was the original object, its map still zoomed, and neither the GeoKit tag nor `Control.Draw` had leaked into the parent. Put the **legacy editor** in the child if the host already owns `L`.

Keep the v2 panel optional and map-only. The frame separates JS globals, custom-element registries and styles, not trust: same-origin frames can reach each other. This is not a security boundary or a hot-swappable GeoKit renderer. Do not patch `window.L` around imports or loosen the Draw guard.

Before considering native v2 editing, replace/port Draw, test ruler independently, then remove GeoKit's v1 factory and subclass assumptions (`src/lib/MapController.ts` calls `Lns.map` and `Lns.featureGroup`; `src/lib/draw/L.Draw.Cake.ts` subclasses Draw). Gate any future adapter on actual create/edit/delete and GeoJSON round trips with a preloaded host. This probe does not certify other plugins, touch input, tile-provider networking, performance, other browsers, or other v2 prereleases.
