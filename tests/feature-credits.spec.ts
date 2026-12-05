import { afterEach, it, expect, vi } from "vitest";
import "@src/index";
import type {
  LeafletDrawMapElement,
  Feature,
  FeatureCollection,
} from "@src/index";

afterEach(() => document.body.replaceChildren());
async function mount() {
  const el = document.createElement("leaflet-geokit") as LeafletDrawMapElement;
  el.setAttribute("log-level", "silent");
  el.setAttribute("tile-url", "data:image/png;base64,");
  el.setAttribute("tile-attribution", "Independent tiles");
  document.body.append(el);
  await vi.waitFor(() => expect(el.status.ready).toBe(true));
  return el;
}
const point = (id: string, properties: Feature["properties"]): Feature => ({
  type: "Feature",
  id,
  properties,
  geometry: { type: "Point", coordinates: [1, 2] },
});
const fc = (...features: Feature[]): FeatureCollection => ({
  type: "FeatureCollection",
  features,
});
const record = (text: string, url?: string) => ({
  "geokit:credits": [{ text, url }],
});
const alpha = record("Parcel survey", "https://alpha.invalid/license");
const beta = record("Parcel survey", "https://beta.invalid/license");

it("credits follow visible feature membership, not provider, id alone, or arbitrary attribution strings", async () => {
  const el = await mount(),
    strip = el.shadowRoot!.querySelector(".leaflet-control-attribution")!;
  const links = () =>
    Array.from(strip.querySelectorAll("a"))
      .filter((link) => link.textContent === "Parcel survey")
      .map((a) => a.href)
      .sort();
  await el.addFeatures(
    fc(
      point("seed", { attribution: "Unrelated data" }),
      point("a", alpha),
      point("b", alpha),
    ),
  );
  await el.addFeatures(fc(point("c", beta)));
  expect(links()).toEqual([
    "https://alpha.invalid/license",
    "https://beta.invalid/license",
  ]);
  expect(strip.textContent).not.toContain("Unrelated data");
  const group = el.getLayers().find((l) => l.featureIds.includes("c"))!;
  await el.setLayerVisibility(group.id, false);
  expect(links()).toEqual(["https://alpha.invalid/license"]);
  await el.setLayerVisibility(group.id, true);
  await el.removeFeature("a");
  expect(links()).toHaveLength(2);
  await el.updateFeature("b", point("b", {}));
  expect(links()).toEqual(["https://beta.invalid/license"]);
  const exported = await el.getGeoJSON();
  await el.clearLayers();
  expect(links()).toEqual([]);
  expect(strip.textContent).toContain("Independent tiles");
  await el.loadGeoJSON(exported);
  expect(links()).toEqual(["https://beta.invalid/license"]);
  await el.loadGeoJSON(fc(point("c", {})));
  expect(links()).toEqual([]);
  expect(strip.textContent).toContain("Independent tiles");
});

it("restored credits cannot inject HTML, unsafe links, or credentials", async () => {
  const el = await mount();
  await el.loadGeoJSON(
    fc(
      point("bad", {
        "geokit:credits": [
          { text: "<img src=x>", url: "javascript:alert(1)" },
          { text: "Private", url: "https://name:pass@fixture.invalid/" },
          null,
          { text: 4 },
        ],
      }),
    ),
  );
  const strip = el.shadowRoot!.querySelector(".leaflet-control-attribution")!;
  expect(strip.textContent).toContain("<img src=x>");
  expect(strip.textContent).toContain("Private");
  expect(
    strip.querySelector('img, a[href^="javascript:"], a[href*="pass@"]'),
  ).toBeNull();
});
