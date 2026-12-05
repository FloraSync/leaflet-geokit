import type { Geometry } from "geojson";

export interface GeocodingResult {
  label: string;
  latitude: number;
  longitude: number;
  /** Without geometry the result can only be used to center the map. */
  geometry?: Geometry;
}

export interface GeocodingProvider {
  /** Visible plain-text credit for the search data (independent of the tiles). */
  attribution: string;
  attributionUrl?: string;
  search(
    query: string,
    context: { signal: AbortSignal },
  ): Promise<readonly GeocodingResult[]>;
}

export interface NominatimOptions {
  /** Full HTTP(S) search endpoint or same-origin path. No default. */
  endpoint: string;
  attribution?: string;
  attributionUrl?: string;
}

export interface GeocodingStartDetail {
  query: string;
}
export interface GeocodingResultsDetail extends GeocodingStartDetail {
  results: GeocodingResult[];
}
/** Emitted only after an explicit Add appended one or more features. */
export interface GeocodingAddedDetail {
  featureIds: string[];
}
export interface GeocodingErrorDetail {
  query?: string;
  code: "configuration" | "search" | "center" | "add" | "load";
}
