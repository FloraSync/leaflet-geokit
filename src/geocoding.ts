import type {
  GeocodingProvider,
  GeocodingResult,
  NominatimOptions,
} from "./types/geocoding";
import { validateGeoJSON } from "./utils/geojson-pipeline";
export type * from "./types/geocoding";

const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** @internal Take a detached snapshot of a provider row, not a reference to its data. */
export function normalizeResult(row: unknown): GeocodingResult | null {
  if (!record(row)) return null;
  const { label, latitude, longitude, geometry } = row;
  if (
    typeof label !== "string" ||
    !label.trim() ||
    typeof latitude !== "number" ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    typeof longitude !== "number" ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    return null;
  const result = { label: label.trim(), latitude, longitude };
  if (geometry === undefined) return result;
  // Wrapping a Feature rejects FeatureCollections/Features masquerading as geometries.
  const { diagnostics } = validateGeoJSON({
    type: "Feature",
    properties: null,
    geometry,
  });
  if (diagnostics.some((d) => d.severity !== "info")) return null;
  return {
    ...result,
    geometry: structuredClone(geometry) as GeocodingResult["geometry"],
  };
}

const number = (value: unknown) =>
  typeof value === "string" &&
  /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)
    ? Number(value)
    : value;

export function createNominatimProvider(
  options: NominatimOptions,
): GeocodingProvider {
  if (typeof options?.endpoint !== "string" || !options.endpoint.trim())
    throw new Error("A search endpoint is required.");
  const endpoint = new URL(options.endpoint, globalThis.location?.href);
  if (
    !["http:", "https:"].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password
  )
    throw new Error("Expected an HTTP(S) search endpoint without credentials.");
  if (
    options.attribution !== undefined &&
    (typeof options.attribution !== "string" || !options.attribution.trim())
  )
    throw new Error("Expected a nonempty attribution.");
  return {
    attribution: options.attribution ?? "© OpenStreetMap contributors",
    attributionUrl:
      options.attributionUrl ??
      (options.attribution
        ? undefined
        : "https://www.openstreetmap.org/copyright"),
    async search(query, { signal }) {
      const url = new URL(endpoint);
      for (const [key, value] of Object.entries({
        q: query,
        format: "jsonv2",
        limit: "5",
        polygon_geojson: "1",
      }))
        url.searchParams.set(key, value);
      const response = await fetch(url, {
        signal,
        headers: { Accept: "application/json" },
        credentials: "omit",
        redirect: "error",
      });
      if (!response.ok)
        throw new Error(`Search failed (HTTP ${response.status}).`);
      const rows: unknown = await response.json();
      if (!Array.isArray(rows))
        throw new Error("Expected a search result array.");
      return rows.flatMap((row) => {
        if (!record(row)) return [];
        const result = normalizeResult({
          label: row.display_name,
          latitude: number(row.lat),
          longitude: number(row.lon),
          geometry: row.geojson,
        });
        return result ? [result] : [];
      });
    },
  };
}
