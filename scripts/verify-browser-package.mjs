/* global document */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";

// Load the actual archive bytes, with no Vite server, source aliases, or CDN.
assert.equal(
  process.argv.length,
  3,
  "Usage: verify-browser-package.mjs <package.tgz>",
);
const archive = resolve(process.argv[2]);
const readEntry = (name) =>
  execFileSync("tar", ["-xOzf", archive, `package/${name}`], {
    maxBuffer: 16 * 1024 * 1024,
  });
const manifest = JSON.parse(readEntry("package.json").toString());
const origin = "http://geokit.test";
const browser = await chromium.launch();
try {
  for (const entry of [".", "./django"]) {
    const js = readEntry(manifest.exports[entry].import.replace(/^\.\//, ""));
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.route("**/*", (route) => {
      const url = route.request().url();
      if (url === `${origin}/`)
        return route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><textarea id="field"></textarea>',
        });
      if (url === `${origin}/entry.js`)
        return route.fulfill({ contentType: "text/javascript", body: js });
      errors.push(`Unexpected request: ${url}`);
      return route.abort();
    });
    await page.goto(origin);
    await page.evaluate(async (entry) => {
      const report = (message) => {
        document.body.dataset.error = message;
      };
      document.addEventListener(
        "leaflet-draw:error",
        (event) =>
          report(
            `${event.detail.code}: ${event.detail.cause?.message ?? event.detail.message}`,
          ),
        true,
      );
      const module = await import("/entry.js");
      const attrs = {
        latitude: 39,
        longitude: -105,
        zoom: 12,
        "draw-marker": true,
        "tile-url":
          "data:image/svg+xml," +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
          ),
        "tile-attribution": "Local test fixture",
      };
      if (entry === "./django") {
        document.querySelector("#field").value = JSON.stringify({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: { name: "saved point" },
              geometry: { type: "Point", coordinates: [-105, 39] },
            },
          ],
        });
        module.initDjangoGeokit("#field", {
          elementAttributes: attrs,
          onError: (error) => report(error.message),
        });
      } else {
        const map = document.createElement("leaflet-geokit");
        map.style.cssText = "display:block;height:400px";
        for (const [name, value] of Object.entries(attrs))
          map.setAttribute(name, String(value));
        document.body.append(map);
      }
    }, entry);
    await page.waitForFunction(
      () =>
        document.body.dataset.error ||
        document.querySelector("leaflet-geokit")?.status.ready,
    );
    const checkErrors = async () => {
      assert.equal(
        await page.locator("body").getAttribute("data-error"),
        null,
        `${entry}: map or shim reported an error`,
      );
      assert.deepEqual(
        errors,
        [],
        `${entry}: browser errors or unexpected network requests`,
      );
    };
    await checkErrors();
    const isWidget = entry === "./django";
    const markers = page.locator(".leaflet-marker-pane .leaflet-marker-icon");
    await expect(markers).toHaveCount(isWidget ? 1 : 0);
    await page.locator(".leaflet-draw-draw-marker").click();
    await page
      .locator(".leaflet-container")
      .click({ position: { x: 120, y: 120 } });
    await expect(markers).toHaveCount(isWidget ? 2 : 1);
    const data = await page
      .locator("leaflet-geokit")
      .evaluate((map) => map.getGeoJSON());
    assert.equal(data.features.length, isWidget ? 2 : 1);
    assert.ok(
      data.features.every(
        ({ geometry }) =>
          geometry.type === "Point" &&
          geometry.coordinates.every(Number.isFinite),
      ),
    );
    if (isWidget) {
      await expect
        .poll(async () => JSON.parse(await page.locator("#field").inputValue()))
        .toEqual(data);
      assert.ok(
        data.features.some(
          ({ properties, geometry }) =>
            properties.name === "saved point" &&
            geometry.coordinates[0] === -105 &&
            geometry.coordinates[1] === 39,
        ),
      );
    }
    await checkErrors();
    await page.close();
    console.log(
      `Packed ${entry} passed: rendered map and drew a marker${isWidget ? "; reopened and synchronized the GeoJSON field" : ""}.`,
    );
  }
} finally {
  await browser.close();
}
