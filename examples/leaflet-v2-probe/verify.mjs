/* global URL, console, process, document, window, customElements, location, L */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, before, after } from "node:test";
import { chromium } from "playwright-core";

const origin = "http://probe.test";
const pkg = "/node_modules/";
const v1 = `${pkg}leaflet/dist/`;
const v2 = `${pkg}leaflet-v2/dist/`;
const draw = `${pkg}leaflet-draw/dist/leaflet.draw.js`;
const ruler = `${pkg}leaflet-ruler/src/leaflet-ruler.js`;
const dist = `${pkg}@florasync/leaflet-geokit/dist/leaflet-geokit`;
const basic = ["/map.html", "/index.html", "/tile.svg"];
const assets = new Set([
  ...basic,
  `${v1}leaflet.css`,
  `${v2}leaflet.css`,
  `${v1}leaflet-src.esm.js`,
  `${v1}leaflet.js`,
  `${v2}leaflet.js`,
  `${v2}leaflet-global.js`,
  draw,
  ruler,
  `${dist}.es.js`,
  `${dist}.external.es.js`,
]);
const mime = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  svg: "image/svg+xml",
};
const disk = (path) => new URL(`.${path}`, import.meta.url);
let browser;
before(async () => {
  browser = await chromium.launch({
    channel: process.env.CHROME_CHANNEL || "chrome",
    chromiumSandbox: true,
  });
  console.log(`Chromium ${browser.version()}`);
});
after(async () => {
  await browser?.close();
});

// No listener, proxy, CDN, or fall-through: every document and subresource is fulfilled locally or aborted.
async function harness(t, experiment = "") {
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  const page = await ctx.newPage();
  const paths = [],
    unexpected = [],
    errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message));
  t.after(async () => {
    await ctx.close();
    assert.deepEqual(unexpected, [], "unhandled network request");
    assert.deepEqual(errors, [], "uncaught page error");
  });
  await ctx.route("**/*", async (route) => {
    const url = new URL(route.request().url()),
      path = url.pathname;
    if (url.origin === origin && route.request().method() === "GET") {
      paths.push(path);
      if (path === "/experiment" && experiment)
        return route.fulfill({ contentType: mime.html, body: experiment });
      if (assets.has(path)) {
        let body;
        try {
          body = await readFile(disk(path));
        } catch (e) {
          unexpected.push(`Unreadable fixture: ${path} (${e.code})`);
          return route.abort();
        }
        return route.fulfill({
          contentType: mime[path.split(".").pop()],
          body,
        });
      }
    }
    unexpected.push(url.href);
    await route.abort();
  });
  return { page, paths };
}

for (const [engine, version] of [
  ["v1", "1.9.4"],
  ["v2", "2.0.0-beta.6"],
]) {
  test(`${version}: visible GeoJSON polygon, fixture tiles and working zoom`, async (t) => {
    const { page, paths } = await harness(t);
    assert.equal(
      (await page.goto(`${origin}/map.html?engine=${engine}`)).status(),
      200,
      "basic example is available",
    );
    await page.getByText(version, { exact: true }).waitFor();
    const polygon = page.locator(".leaflet-overlay-pane svg path");
    assert.ok((await polygon.boundingBox()).width > 10);
    await page.waitForFunction(() =>
      [...document.querySelectorAll("img.leaflet-tile-loaded")].some(
        (i) => i.naturalWidth === 256,
      ),
    );
    assert.ok(paths.includes("/tile.svg"));
    assert.ok(!paths.some((p) => p.startsWith(engine === "v2" ? v1 : v2)));
    assert.equal(await page.evaluate(() => typeof window.L), "undefined");
    await page.locator(".leaflet-control-zoom-in").click();
    await page.getByText("Zoom: 5", { exact: true }).waitFor();
  });
}

async function drawPoint(page) {
  await page.locator(".leaflet-draw-draw-marker").click();
  await page
    .locator("leaflet-geokit .leaflet-container")
    .click({ position: { x: 200, y: 120 } });
  const points = await page
    .locator("leaflet-geokit")
    .evaluate(async (el) =>
      (await el.getGeoJSON()).features.map((f) => f.geometry),
    );
  assert.equal(points.length, 1);
  assert.equal(points[0].type, "Point");
  assert.ok(points[0].coordinates.every(Number.isFinite));
}

test("v2 opt-in: parent GeoKit draws after child mount, removal and remount", async (t) => {
  const { page, paths } = await harness(t);
  assert.equal(
    (await page.goto(`${origin}/index.html`)).status(),
    200,
    "host example is available",
  );
  await page.waitForFunction(
    () => document.querySelector("leaflet-geokit")?.status.ready,
  );
  assert.ok(!paths.some((p) => p.startsWith(v2)));
  assert.equal(await page.locator("iframe").count(), 0);
  const host = await page.evaluateHandle(() => window.L);
  assert.equal(await host.evaluate((L) => L.version), "1.9.4");
  for (let i = 0; i < 2; i++) {
    await page.getByRole("button", { name: "Load v2" }).click();
    const child = page.frameLocator("iframe");
    await child.getByText("2.0.0-beta.6", { exact: true }).waitFor();
    await child.locator(".leaflet-tile-loaded").first().waitFor();
    assert.deepEqual(
      await child
        .locator("body")
        .evaluate(() => [
          typeof window.L,
          !!customElements.get("leaflet-geokit"),
        ]),
      ["undefined", false],
    );
    if (i === 0) {
      await page.getByRole("button", { name: "Remove v2" }).click();
      assert.equal(await page.locator("iframe").count(), 0);
    }
  }
  assert.ok(await page.evaluate((original) => window.L === original, host));
  await drawPoint(page);
});

// In each fresh document the external entry's bare imports resolve to real installed files.
// Only the v1 classic host needs the CJS-style named-export bridge. On v2 test native ESM imports.
function lab(globalScript) {
  // Model 1.x CJS-to-ESM interop without loading a second Leaflet or mocking any API.
  const bridge = `import '${origin}${draw}'; export default globalThis.L; export const {DomEvent, DomUtil, Draw, FeatureGroup, Icon, LatLng, circle, divIcon, latLng, layerGroup, marker} = globalThis.L;`;
  const leaflet =
    globalScript === `${v1}leaflet.js`
      ? `data:text/javascript,${encodeURIComponent(bridge)}`
      : `${v2}leaflet.js`;
  const imports = { leaflet, "leaflet-draw": draw, "leaflet-ruler": ruler };
  return `<!doctype html><script type="importmap">${JSON.stringify({ imports })}</script>${globalScript ? `<script src="${globalScript}"></script>` : ""}<body>`;
}

test("1.9.4: GeoKit /external with real Draw + ruler draws and exports a point", async (t) => {
  const { page } = await harness(t, lab(`${v1}leaflet.js`));
  await page.goto(`${origin}/experiment`);
  await page.evaluate(async (dist) => {
    await import(`${dist}.external.es.js`);
    const el = document.createElement("leaflet-geokit");
    el.style.cssText = "display:block;height:360px";
    el.setAttribute("use-external-leaflet", "true");
    el.setAttribute("draw-marker", "true");
    el.setAttribute(
      "tile-url",
      `${location.origin}/tile.svg?z={z}&x={x}&y={y}`,
    );
    document.body.append(el);
  }, dist);
  await page.waitForFunction(
    () => document.querySelector("leaflet-geokit")?.status.ready,
  );
  assert.deepEqual(
    await page.evaluate(() => [
      L.version,
      L.drawVersion,
      typeof L.Control.Draw,
      typeof L.Control.Ruler,
    ]),
    ["1.9.4", "1.0.4", "function", "function"],
  );
  await drawPoint(page);
});

test("bundled GeoKit: injecting native v2 with a valid v1 global still creates a v1 map", async (t) => {
  const { page } = await harness(t, "<!doctype html><body>");
  await page.goto(`${origin}/experiment`);
  const state = await page.evaluateHandle(
    async ({ dist, v2 }) => {
      await import(`${dist}.es.js`);
      const host = globalThis.L;
      const candidate = await import(`${v2}leaflet.js`);
      const created = [];
      host.Map.addInitHook(function () {
        created.push(this);
      });
      const el = document.createElement("leaflet-geokit");
      el.style.cssText = "display:block;height:360px";
      el.leafletInstance = candidate;
      el.useExternalLeaflet = true;
      el.setAttribute("draw-marker", "true");
      el.setAttribute(
        "tile-url",
        `${location.origin}/tile.svg?z={z}&x={x}&y={y}`,
      );
      document.body.append(el);
      return { host, candidate, created };
    },
    { dist, v2 },
  );
  await page.waitForFunction(
    () => document.querySelector("leaflet-geokit")?.status.ready,
  );
  const observations = await state.evaluate(({ host, candidate, created }) => [
    host === globalThis.L,
    candidate.version,
    created.length,
    created[0] instanceof host.Map,
    created[0] instanceof candidate.Map,
  ]);
  assert.deepEqual(observations, [true, "2.0.0-beta.6", 1, true, false]);
  await drawPoint(page);
});

test("same realm: bundled GeoKit replaces a preloaded v2 global", async (t) => {
  const { page } = await harness(t, lab(`${v2}leaflet-global.js`));
  await page.goto(`${origin}/experiment`);
  const result = await page.evaluate(async (dist) => {
    const before = globalThis.L;
    await import(`${dist}.es.js`);
    return [
      before.version,
      globalThis.L.version,
      before === globalThis.L,
      !!customElements.get("leaflet-geokit"),
    ];
  }, dist);
  assert.deepEqual(result, ["2.0.0-beta.6", "1.9.4", false, true]);
});

test("separate realm: v1 GeoKit draws without replacing an existing v2 host", async (t) => {
  const { page } = await harness(t, lab(`${v2}leaflet-global.js`));
  await page.goto(`${origin}/experiment`);
  const host = await page.evaluateHandle(() => {
    const container = document.createElement("div");
    container.style.height = "180px";
    document.body.append(container);
    const map = new L.Map(container).setView([0, 0], 4);
    const frame = document.createElement("iframe");
    frame.style.cssText = "width:800px;height:550px";
    frame.src = "/index.html";
    document.body.append(frame);
    return { original: L, map };
  });
  const child = page.frameLocator("iframe");
  await drawPoint(child);
  assert.equal(await child.locator("body").evaluate(() => L.version), "1.9.4");
  await page.locator("iframe").evaluate((frame) => frame.remove());
  const result = await host.evaluate(({ original, map }) => [
    original === window.L,
    L.version,
    map.setZoom(5, { animate: false }).getZoom(),
    !!customElements.get("leaflet-geokit"),
    typeof L.Control.Draw,
  ]);
  assert.deepEqual(result, [true, "2.0.0-beta.6", 5, false, "undefined"]);
});

for (const [label, script, reason] of [
  ["native ESM", null, /^ReferenceError: L is not defined$/],
  [
    "upstream global build",
    `${v2}leaflet-global.js`,
    /^TypeError: L\.Handler\.extend is not a function$/,
  ],
]) {
  test(`v2 ${label}: capture real Draw and GeoKit /external blockers`, async (t) => {
    const { page } = await harness(t, lab(script));
    await page.goto(`${origin}/experiment`);
    const evidence = await page.evaluate(
      async ({ draw, dist }) => {
        const L =
          (await import("leaflet")).default ?? (await import("leaflet"));
        const attempt = async (path) => {
          try {
            await import(path);
            return null;
          } catch (e) {
            return `${e.name}: ${e.message}`;
          }
        };
        // Import the public entry first, so it must exercise its own dependency graph.
        const entryError = await attempt(`${dist}.external.es.js`);
        return {
          version: L.version,
          mapFactory: typeof L.map,
          entryError,
          drawError: await attempt(draw),
          registered: !!customElements.get("leaflet-geokit"),
          control: typeof L.Control.Draw,
          globalVersion: globalThis.L?.version ?? null,
          partialDraw: globalThis.L?.drawVersion ?? null,
          globalControl: typeof globalThis.L?.Control.Draw,
        };
      },
      { draw, dist },
    );
    console.log(label, JSON.stringify(evidence));
    assert.equal(evidence.version, "2.0.0-beta.6");
    assert.equal(evidence.mapFactory, "undefined");
    assert.match(evidence.drawError, reason);
    assert.equal(evidence.entryError, evidence.drawError);
    assert.equal(evidence.registered, false);
    assert.equal(evidence.control, "undefined");
    assert.equal(evidence.globalVersion, script ? "2.0.0-beta.6" : null);
    assert.equal(evidence.partialDraw, script ? "1.0.4" : null);
    assert.equal(evidence.globalControl, "undefined");
  });
}
