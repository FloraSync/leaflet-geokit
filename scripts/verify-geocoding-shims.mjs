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
      properties: { name: "Seed" },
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
            window.writes = 0;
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
                  window.writes++;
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
                    onChangeText: setText,
                    onChangeGeoJSON: (value) => {
                      window.writes++;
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
      await expect.poll(observed).toEqual(before);
      await expect
        .poll(() => page.evaluate(() => window.writes))
        .toBeGreaterThan(0);
      const writes = await page.evaluate(() => window.writes);
      await map.evaluate((el) => {
        window.added = [];
        window.saves = 0;
        el.addEventListener("tool:save", () => window.saves++);
        el.addEventListener("leaflet-geokit:geocoding-added", (event) =>
          window.added.push(event.detail),
        );
        el.geocodingProvider = {
          attribution: "Parcel catalog",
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
      await field.fill("parcel");
      await field.press("Enter");
      await page.getByRole("button", { name: "Parcel", exact: true }).click();
      assert.deepEqual(await live(), before);
      assert.deepEqual(await observed(), before);
      assert.equal(await page.evaluate(() => window.writes), writes);
      await page.getByRole("button", { name: "Add to map" }).click();
      await expect
        .poll(async () => (await live()).features.map((f) => f.properties.name))
        .toEqual(["Seed", "Parcel"]);
      const after = await live();
      await expect
        .poll(observed, { message: `${shim}: actual bound value after Add` })
        .toEqual(after);
      console.log(
        `${shim}: map=${after.features.map((f) => f.properties.name)}; bound=${(await observed()).features.map((f) => f.properties.name)}`,
      );
      if (shim !== "django")
        assert.deepEqual(
          JSON.parse(await page.locator("#geo").textContent()),
          after,
        );
      assert.deepEqual(await page.evaluate(() => window.added), [
        { featureIds: [after.features[1].id] },
      ]);
      assert.equal(await page.evaluate(() => window.saves), 0);
      assert.equal(await page.evaluate(() => window.writes), writes + 1);
      assert.deepEqual(unexpected, []);
      // An ingest hook may legitimately filter out the entire input. No host write on a no-op.
      await map.evaluate((el) =>
        el.addEventListener(
          "leaflet-draw:ingest",
          (event) => {
            event.detail.fc.features = [];
          },
          { once: true },
        ),
      );
      await field.fill("filtered");
      await field.press("Enter");
      await page.getByRole("button", { name: "Parcel", exact: true }).click();
      await page.getByRole("button", { name: "Add to map" }).click();
      await expect(
        map
          .locator("[role=status]")
          .filter({ hasText: "Could not add this result." }),
      ).toBeVisible();
      assert.deepEqual(await observed(), after);
      assert.deepEqual(await live(), after);
      assert.equal(await page.evaluate(() => window.writes), writes + 1);
      assert.equal(await page.evaluate(() => window.added.length), 1);
      assert.equal(await page.evaluate(() => window.saves), 0);
      assert.deepEqual(unexpected, []);
      console.log(
        `Packed ${shim}: selection and filtered Add did not write; one successful Add synchronized ${shim === "django" ? "FormData" : "text and GeoJSON state"} without Save.`,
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
