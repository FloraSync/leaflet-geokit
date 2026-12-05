import type { Feature } from "geojson";
import type { Control, Layer } from "leaflet";

export const CREDIT_KEY = "geokit:credits";
type Credit = { text: string; url?: string };

/** Imported GeoJSON is untrusted. A bad URL must not suppress the credit text. */
export function featureCredits(features: Feature[]): Credit[] {
  const unique = new Map<string, Credit>();
  for (const feature of features) {
    const credits: unknown = feature.properties?.[CREDIT_KEY];
    if (!Array.isArray(credits)) continue;
    for (const row of credits) {
      if (typeof row?.text !== "string" || !row.text.trim()) continue;
      const credit: Credit = { text: row.text.trim() };
      if (typeof row.url === "string") {
        try {
          const url = new URL(row.url);
          if (
            ["https:", "http:"].includes(url.protocol) &&
            !url.username &&
            !url.password
          )
            credit.url = url.href;
        } catch {
          /* Invalid link: render the source as text. */
        }
      }
      unique.set(JSON.stringify(credit), credit);
    }
  }
  return [...unique.values()];
}

/** Leaflet reference-counts credits; bind each source to the actual rendered layer. */
export function bindFeatureCredits(
  feature: Feature,
  layer: Layer,
  control?: Control.Attribution,
) {
  if (!control || !feature.properties?.[CREDIT_KEY]) return;
  for (const { text, url } of featureCredits([feature])) {
    const node = url
      ? document.createElement("a")
      : document.createElement("span");
    if (url) node.setAttribute("href", url);
    node.textContent = text;
    // Leaflet's public attribution API expects HTML. Never interpolate user data.
    const html = node.outerHTML;
    layer.on("add", () => control.addAttribution(html));
    layer.on("remove", () => control.removeAttribution(html));
  }
}
