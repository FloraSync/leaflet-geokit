/* global document */
import assert from "node:assert/strict";
import { posix } from "node:path";
import { execFileSync } from "node:child_process";
import { chromium, expect } from "@playwright/test";

import { verifyGeocodingShims } from "./verify-geocoding-shims.mjs";

const archive = process.argv[2];
assert.ok(
  archive,
  "Usage: node scripts/verify-geocoding-package.mjs <archive.tgz>",
);
const entries = new Set(
  execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }).split("\n"),
);
const read = (path) =>
  execFileSync("tar", ["-xOzf", archive, path], {
    maxBuffer: 16 * 1024 * 1024,
  });
const origin = "https://fixture.invalid";
const label = "<img src=x onerror=alert(1)> Parcel";
const geometry = {
  type: "Polygon",
  coordinates: [
    [
      [-104, 39],
      [-103, 39],
      [-103, 40],
      [-104, 39],
    ],
  ],
};
const browser = await chromium.launch();
async function verifyComponent() {
  for (const format of ["es", "umd"]) {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const scripts = [],
      queries = [],
      unexpected = [];
    page.on("pageerror", (e) => unexpected.push(e.message));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      const { pathname } = url;
      if (url.origin === origin) {
        if (pathname === "/")
          return route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><leaflet-geokit style="display:block;height:450px" tile-url="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'/%3E" tile-attribution="Fixture tiles" log-level="silent" zoom="13"></leaflet-geokit><script>document.querySelector("leaflet-geokit").geocodingProvider = null</script><script ${format === "es" ? 'type="module"' : ""} src="/assets/leaflet-geokit.${format}.js"></script>`,
          });
        if (pathname.startsWith("/assets/") && pathname.endsWith(".js")) {
          const name = "package/dist/" + pathname.slice("/assets/".length);
          if (entries.has(name)) {
            scripts.push(pathname);
            return route.fulfill({
              contentType: "text/javascript",
              body: read(name),
            });
          }
        }
        if (["/proxy/search", "/replacement"].includes(pathname)) {
          queries.push([pathname, url.searchParams.get("q")]);
          assert.equal(url.searchParams.get("format"), "jsonv2");
          assert.equal(url.searchParams.get("polygon_geojson"), "1");
          return route.fulfill({
            json: [
              {
                display_name: label,
                lat: "39.25",
                lon: "-103.75",
                geojson: geometry,
              },
              { display_name: "Bad", lat: "", lon: false },
            ],
          });
        }
      }
      unexpected.push(route.request().url());
      return route.abort();
    });
    await page.goto(origin);
    await page.waitForFunction(
      () => document.querySelector("leaflet-geokit")?.status?.ready,
    );
    const map = page.locator("leaflet-geokit");
    const field = page.getByRole("searchbox", { name: "Search places" });
    assert.equal(await field.count(), 0);
    assert.deepEqual(scripts, [`/assets/leaflet-geokit.${format}.js`]);
    const before = await map.evaluate(async (el) => {
      await el.addFeatures({
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { name: "Existing" },
            geometry: { type: "Point", coordinates: [0, 0] },
          },
        ],
      });
      el._controller.map.setZoom(14, { animate: false }); // Preserve user zoom, not the initial attribute.
      el.dataset.saves = "0";
      el.addEventListener(
        "tool:save",
        () => (el.dataset.saves = String(Number(el.dataset.saves) + 1)),
      );
      el.dataset.ingests = "0";
      el.addEventListener(
        "leaflet-draw:ingest",
        () => (el.dataset.ingests = String(Number(el.dataset.ingests) + 1)),
      );
      el.setAttribute("geocoding-provider", "nominatim");
      el.setAttribute(
        "geocoding-options",
        JSON.stringify({ endpoint: "/proxy/search" }),
      );
      el.setAttribute("geocoding-placeholder", "Find a parcel");
      el.setAttribute("geocoding", "");
      return (await el.getGeoJSON()).features;
    });
    await expect(field).toBeVisible();
    await expect(field).toHaveAttribute("placeholder", "Find a parcel");
    const attribution = page.getByRole("link", {
      name: "© OpenStreetMap contributors",
    });
    await expect(attribution).toBeVisible();
    // A property set before upgrade must not shadow later configuration changes.
    await map.evaluate((el) => {
      el.geocodingProvider = {
        attribution: "Local catalog",
        search: async () => [],
      };
    });
    await expect(map.getByText("Local catalog", { exact: true })).toBeVisible();
    await map.evaluate((el) => {
      el.geocodingProvider = null;
    });
    await expect(attribution).toBeVisible();
    await field.fill("lot & unit");
    assert.deepEqual(queries, []);
    await field.press("Enter");
    const result = page.getByRole("button", { name: label, exact: true });
    await result.focus();
    await result.press("Enter");
    await expect
      .poll(() =>
        map.evaluate((el) => {
          const { lat, lng } = el._controller.map.getCenter();
          return [lat, lng].map((n) => Number(n.toFixed(2)));
        }),
      )
      .toEqual([39.25, -103.75]);
    await expect(map).toHaveAttribute("data-ingests", "0");
    assert.deepEqual(
      await map.evaluate(async (el) => (await el.getGeoJSON()).features),
      before,
    );
    assert.equal(await map.evaluate((el) => el._controller.map.getZoom()), 14);
    await expect(page.locator("li img")).toHaveCount(0);
    const add = page.getByRole("button", { name: "Add to map" });
    await expect(add).toHaveCount(0);
    await map.evaluate((el) => {
      el.setAttribute("geocoding-ingest", "");
      el.setAttribute(
        "geocoding-options",
        JSON.stringify({ endpoint: "/replacement" }),
      );
    });
    await expect(result).toHaveCount(0);
    await field.fill("second");
    await field.press("Enter");
    await result.click();
    await expect(map).toHaveAttribute("data-ingests", "0");
    await add.click();
    await expect
      .poll(() =>
        map.evaluate(async (el) =>
          (await el.getGeoJSON()).features.map((f) => f.geometry),
        ),
      )
      .toEqual([before[0].geometry, geometry]);
    await expect(map).toHaveAttribute("data-saves", "0");
    await expect(map).toHaveAttribute("data-ingests", "1");
    const credits = map.locator(".leaflet-control-attribution");
    const osmCredit = credits.getByRole("link", {
      name: "© OpenStreetMap contributors",
    });
    await expect(credits).toContainText("Fixture tiles");
    await map.evaluate((el, geometry) => {
      el.geocodingProvider = {
        attribution: "Survey",
        attributionUrl: "https://survey.invalid/license",
        search: async () => [
          { label: "Survey parcel", latitude: 39, longitude: -104, geometry },
        ],
      };
    }, geometry);
    await expect(map.locator(".geokit-geocoding small")).toHaveText("Survey");
    await expect(osmCredit).toBeVisible();
    await expect(osmCredit).toHaveAttribute(
      "href",
      "https://www.openstreetmap.org/copyright",
    );
    const surveyCredit = credits.getByRole("link", { name: "Survey" });
    await expect(surveyCredit).toHaveCount(0);
    await field.fill("survey");
    await field.press("Enter");
    await page.getByRole("button", { name: "Survey parcel" }).click();
    await expect(surveyCredit).toHaveCount(0);
    await add.click();
    await expect(surveyCredit).toHaveAttribute(
      "href",
      "https://survey.invalid/license",
    );
    await map.evaluate((el) => el.removeAttribute("geocoding"));
    await expect(field).toHaveCount(0);
    await expect(osmCredit).toBeVisible();
    await expect(surveyCredit).toBeVisible();
    // Save unmerged provenance for an independent export/reload and replacement check.
    const snapshot = await map.evaluate((el) => el.exportGeoJSON());
    const exported = await map.evaluate(async (el) => {
      await el.mergePolygons({ properties: { name: "Merged" } });
      return el.exportGeoJSON();
    });
    const merged = exported.features.filter(
      (f) => f.properties.name === "Merged",
    );
    assert.ok(merged.length);
    assert.ok(merged.every((f) => f.properties["geokit:credits"].length === 2));
    await expect(osmCredit).toHaveCount(1);
    await expect(surveyCredit).toHaveCount(1);
    await map.evaluate((el) => el.clearLayers());
    await expect(surveyCredit).toHaveCount(0);
    await expect(osmCredit).toHaveCount(0);
    await expect(credits).toContainText("Fixture tiles");
    await map.evaluate((el, fc) => el.loadGeoJSON(fc), snapshot);
    await expect(osmCredit).toBeVisible();
    await expect(surveyCredit).toBeVisible();
    const surveyId = snapshot.features.find(
      (f) => f.properties.name === "Survey parcel",
    ).id;
    await map.evaluate((el, id) => el.removeFeature(id), surveyId);
    await expect(surveyCredit).toHaveCount(0);
    await expect(osmCredit).toBeVisible();
    const osmFeature = snapshot.features.find(
      (f) => f.properties.name === label,
    );
    await map.evaluate(
      (el, f) =>
        el.addFeatures({
          type: "FeatureCollection",
          features: [{ ...f, properties: { name: "Independent replacement" } }],
        }),
      osmFeature,
    );
    await expect(osmCredit).toHaveCount(0);
    await expect(credits).toContainText("Fixture tiles");
    assert.deepEqual(queries, [
      ["/proxy/search", "lot & unit"],
      ["/replacement", "second"],
    ]);
    assert.deepEqual(unexpected, []);
    assert.ok(scripts.length > 1);
    await page.close();
    console.log(
      `${format}: packed lazy control, keyboard search, map center, explicit geometry add, endpoint swap, independent credits across provider swap/disable/merge/clear/reload/removal/replacement; ${queries.length} fixture searches, no external traffic.`,
    );
  }
  const checked = [];
  for (const path of entries) {
    if (!/^package\/dist\/.+\.js\.map$/.test(path)) continue;
    const { sources } = JSON.parse(read(path));
    if (!sources.some((s) => s.endsWith("LeafletDrawMapElement.ts"))) continue;
    assert.ok(
      !sources.some((s) => /\/(?:geocoding|geocoding-control)\.ts$/.test(s)),
      `Geocoding leaked into ${path}`,
    );
    const js = path.slice(0, -4),
      target = read(js)
        .toString()
        .match(/import\("([^"()]*geocoding-control\.js)"\)/)?.[1];
    assert.ok(
      target && entries.has(posix.join(posix.dirname(js), target)),
      `Missing packed dynamic import target: ${js}`,
    );
    checked.push(js);
  }
  assert.equal(
    checked.length,
    8,
    "Expected root ES/UMD, external, Django, and four framework builds",
  );
  console.log(
    `${checked.length} packed component bundles: isolated geocoding, all dynamic targets present.`,
  );
}
try {
  const checks = await Promise.allSettled([
    verifyComponent(),
    verifyGeocodingShims(browser, read, entries, archive),
  ]);
  const errors = checks
    .filter((c) => c.status === "rejected")
    .map((c) => c.reason);
  if (errors.length)
    throw new AggregateError(errors, "Packed geocoding regressions");
} finally {
  await browser.close();
}
