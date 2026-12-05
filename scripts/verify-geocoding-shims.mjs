/* global document, window */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect } from "@playwright/test";

// Load the real installed peer runtimes, but every GeoKit module comes from the archive.
const require = createRequire(import.meta.url);
const peer = (name, path) =>
  readFileSync(join(dirname(require.resolve(name + "/package.json")), path));
const seed = {
  type: "FeatureCollection",
  features: [
    {
      type: "Feature",
      id: "seed",
      properties: {
        name: "Seed",
        "geokit:credits": [
          { text: "Seed survey", url: "https://seed.invalid/license" },
        ],
      },
      geometry: { type: "Point", coordinates: [0, 0] },
    },
  ],
};

export async function verifyGeocodingShims(browser, read, entries) {
  const failures = [];
  for (const shim of ["django", "react", "preact"]) {
    const page = await browser.newPage({ serviceWorkers: "block" });
    try {
      const origin = "https://consumers.invalid";
      const unexpected = [];
      page.on("pageerror", (err) => unexpected.push(err.message));
      await page.route("**/*", (route) => {
        const { origin: requestOrigin, pathname } = new URL(
          route.request().url(),
        );
        if (requestOrigin === origin) {
          if (pathname === "/")
            return route.fulfill({
              contentType: "text/html",
              body: `<!doctype html><style>leaflet-geokit {display:block;height:400px}</style><script type="importmap">{"imports":{"react":"/react-module.js","preact":"/preact.mjs","preact/hooks":"/hooks.mjs"}}</script><form><textarea name="geometry"></textarea></form><main></main>`,
            });
          const file = "package/dist" + pathname;
          if (entries.has(file) && pathname.endsWith(".js"))
            return route.fulfill({
              contentType: "text/javascript",
              body: read(file),
            });
          if (pathname === "/react-module.js")
            return route.fulfill({
              contentType: "text/javascript",
              body: "export default window.React; export const {useEffect,useMemo,useRef}=window.React;",
            });
          if (pathname === "/preact.mjs" || pathname === "/hooks.mjs")
            return route.fulfill({
              contentType: "text/javascript",
              body: readFileSync(
                new URL(
                  import.meta.resolve(
                    pathname === "/preact.mjs" ? "preact" : "preact/hooks",
                  ),
                ),
              ),
            });
        }
        // Framework effects apply attributes after first mount; intercept default tiles too.
        if (
          new URL(route.request().url()).hostname.endsWith(
            ".tile.openstreetmap.org",
          )
        )
          return route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
          });
        unexpected.push(route.request().url());
        return route.abort();
      });
      await page.goto(origin);
      if (shim === "react") {
        await page.addScriptTag({
          content: peer("react", "umd/react.production.min.js").toString(),
        });
        await page.addScriptTag({
          content: peer(
            "react-dom",
            "umd/react-dom.production.min.js",
          ).toString(),
        });
      }
      await page.evaluate(
        ({ shim, seed }) => {
          void (async () => {
            const attrs = {
              "max-zoom": 18,
              "draw-marker": true,
              "tile-url":
                'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg"/%3E',
              "tile-attribution": "Fixture tiles",
              "log-level": "silent",
              geocoding: true,
              "geocoding-ingest": true,
            };
            const initialGeoJSONText = JSON.stringify(seed);
            window.writes = { text: 0, geo: 0 };
            if (shim === "django") {
              const { initDjangoGeokit } = await import("/django/index.js");
              const field = document.querySelector("textarea");
              field.value = initialGeoJSONText;
              const desc = Object.getOwnPropertyDescriptor(
                Object.getPrototypeOf(field),
                "value",
              );
              Object.defineProperty(field, "value", {
                configurable: true,
                get() {
                  return desc.get.call(this);
                },
                set(value) {
                  window.writes.text++;
                  desc.set.call(this, value);
                },
              });
              initDjangoGeokit("textarea", { elementAttributes: attrs });
            } else {
              const react = shim === "react";
              const runtime = react ? window.React : await import("preact");
              const { useState } = react
                ? runtime
                : await import("preact/hooks");
              const h = react ? runtime.createElement : runtime.h;
              const { default: MapWidget } = await import(
                `/${shim}-bundled/index.js`
              );
              const App = () => {
                const [text, setText] = useState(initialGeoJSONText);
                const [geo, setGeo] = useState(seed);
                return h(
                  "div",
                  null,
                  h(MapWidget, {
                    attributes: attrs,
                    initialGeoJSONText,
                    onChangeText: (value) => {
                      window.writes.text++;
                      setText(value);
                    },
                    onChangeGeoJSON: (value) => {
                      window.writes.geo++;
                      setGeo((previous) =>
                        JSON.stringify(previous) === JSON.stringify(value)
                          ? previous
                          : value,
                      );
                    },
                  }),
                  h("output", { id: "text" }, text),
                  h("output", { id: "geo" }, JSON.stringify(geo)),
                );
              };
              const root = document.querySelector("main");
              if (react) window.ReactDOM.createRoot(root).render(h(App));
              else runtime.render(h(App), root);
            }
          })().then(
            () => (document.body.dataset.mounted = "yes"),
            (err) => (document.body.dataset.mounted = String(err)),
          );
        },
        { shim, seed },
      );
      await expect(page.locator("body")).toHaveAttribute("data-mounted", "yes");
      const map = page.locator("leaflet-geokit");
      const live = () => map.evaluate((el) => el.getGeoJSON());
      const observed = () =>
        page.evaluate(
          (shim) =>
            JSON.parse(
              shim === "django"
                ? new FormData(document.querySelector("form")).get("geometry")
                : document.querySelector("#text")?.textContent || "null",
            ),
          shim,
        );
      await expect
        .poll(async () => (await live()).features.map((f) => f.id))
        .toEqual(["seed"]);
      const before = await live();
      const assertBound = async (expected) => {
        await expect
          .poll(observed, { message: `${shim}: bound text` })
          .toEqual(expected);
        if (shim !== "django")
          await expect
            .poll(async () =>
              JSON.parse(await page.locator("#geo").textContent()),
            )
            .toEqual(expected);
      };
      await assertBound(before);
      await expect
        .poll(() => page.evaluate(() => window.writes.text))
        .toBeGreaterThan(0);
      const writes = await page.evaluate(() => window.writes);
      await map.evaluate((el) => {
        window.added = [];
        window.saves = 0;
        window.ingests = 0;
        el.addEventListener("leaflet-draw:ingest", () => window.ingests++);
        el.addEventListener("tool:save", () => window.saves++);
        el.addEventListener("leaflet-geokit:geocoding-added", (event) =>
          window.added.push(event.detail),
        );
        el.geocodingProvider = {
          attribution: "Parcel catalog",
          attributionUrl: "https://parcel.invalid/license",
          search: async () => [
            {
              label: "Parcel",
              latitude: 2,
              longitude: 1,
              geometry: { type: "Point", coordinates: [1, 2] },
            },
          ],
        };
      });
      const field = page.getByRole("searchbox", { name: "Search places" });
      const add = page.getByRole("button", { name: "Add to map" });
      const status = map.locator(".geokit-geocoding [role=status]");
      const select = async (query) => {
        await field.fill(query);
        await field.press("Enter");
        await page.getByRole("button", { name: "Parcel", exact: true }).click();
      };
      const assertCounts = async (ingests, added) => {
        assert.deepEqual(
          await page.evaluate(() => ({
            ingests: window.ingests,
            added: window.added,
            saves: window.saves,
            writes: window.writes,
          })),
          {
            ingests,
            added,
            saves: 0,
            writes: {
              text: writes.text + added.length,
              geo: writes.geo + (shim === "django" ? 0 : added.length),
            },
          },
        );
      };
      const credits = map.locator(".leaflet-control-attribution");
      const assertLayers = async (count) => {
        assert.equal(await map.evaluate((el) => el.status.featureCount), count);
        await expect(
          map.locator(".leaflet-marker-pane .leaflet-marker-icon"),
        ).toHaveCount(count);
        const seedCredit = credits.getByRole("link", { name: "Seed survey" });
        await expect(seedCredit).toBeVisible();
        await expect(seedCredit).toHaveAttribute(
          "href",
          "https://seed.invalid/license",
        );
        const parcelCredit = credits.getByRole("link", {
          name: "Parcel catalog",
        });
        if (count === 1) await expect(parcelCredit).toHaveCount(0);
        else {
          await expect(parcelCredit).toBeVisible();
          await expect(parcelCredit).toHaveAttribute(
            "href",
            "https://parcel.invalid/license",
          );
        }
      };
      await select("parcel");
      assert.deepEqual(await live(), before);
      await assertBound(before);
      await assertCounts(0, []);
      await assertLayers(1);

      // A valid provider result becomes invalid only inside the documented transform hook.
      await map.evaluate((el) =>
        el.addEventListener(
          "leaflet-draw:ingest",
          (event) => {
            event.detail.fc.features[0].geometry.coordinates = [];
          },
          { once: true },
        ),
      );
      await add.click();
      await expect(status).toHaveText("Could not add this result.");
      const failed = await live();
      await assertBound(before);
      await assertCounts(1, []);
      await assertLayers(1);

      // Retry the same selected result without a second search or transform.
      await add.click();
      await expect(status).toHaveText("Added to map.");
      const after = await live();
      await assertBound(after);
      const points = (fc) =>
        fc.features
          .map((f) => `${f.properties.name}[${f.geometry.coordinates}]`)
          .join(", ");
      console.log(
        `${shim}: map after failed Add=${points(failed)}; bound after retry=${points(await observed())}`,
      );
      assert.deepEqual(failed, before);
      assert.deepEqual(
        after.features.map((f) => f.properties.name),
        ["Seed", "Parcel"],
      );
      assert.deepEqual(after.features[0], before.features[0]);
      const parcel = after.features[1];
      assert.deepEqual(parcel.geometry, { type: "Point", coordinates: [1, 2] });
      assert.equal(typeof parcel.id, "string");
      assert.notEqual(parcel.id, before.features[0].id);
      const added = [{ featureIds: [parcel.id] }];
      await assertCounts(2, added);
      await assertLayers(2);

      // No host write for a filtered input or a batch whose last ID collides with Seed.
      for (const [i, query] of ["filtered", "collision"].entries()) {
        await select(query);
        await map.evaluate(
          (el, query) =>
            el.addEventListener(
              "leaflet-draw:ingest",
              ({ detail }) => {
                const [first] = detail.fc.features;
                detail.fc = {
                  type: "FeatureCollection",
                  features:
                    query === "filtered"
                      ? []
                      : [first, { ...first, id: "seed" }],
                };
              },
              { once: true },
            ),
          query,
        );
        await add.click();
        await expect(status).toHaveText("Could not add this result.");
        assert.deepEqual(await live(), after);
        await assertBound(after);
        await assertCounts(3 + i, added);
        await assertLayers(2);
      }
      assert.deepEqual(unexpected, []);
      console.log(
        `Packed ${shim}: retry synchronized once without Save; filtered and colliding batches preserved geometry, credits and bindings.`,
      );
    } catch (error) {
      failures.push(new Error(shim + ": " + error.message));
    } finally {
      await page.close();
    }
  }
  if (failures.length)
    throw new AggregateError(failures, "Packed geocoder shim regressions");
}
