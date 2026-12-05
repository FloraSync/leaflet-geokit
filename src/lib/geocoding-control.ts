import type { LeafletDrawMapElementAPI } from "../types/public";
import type {
  GeocodingAddedDetail,
  GeocodingErrorDetail,
  GeocodingProvider,
  GeocodingResult,
  GeocodingResultsDetail,
  GeocodingStartDetail,
} from "../types/geocoding";
import { createNominatimProvider, normalizeResult } from "../geocoding";
import { CREDIT_KEY } from "./feature-credits";
import { GeoKitEvent } from "../types/events";

type Host = HTMLElement &
  Pick<
    LeafletDrawMapElementAPI,
    "importGeoJSON" | "setView" | "geocodingProvider" | "readOnly"
  >;
function configuredProvider(host: Host): GeocodingProvider {
  if (host.geocodingProvider != null) {
    const p = host.geocodingProvider;
    if (
      typeof p.search !== "function" ||
      typeof p.attribution !== "string" ||
      !p.attribution.trim()
    )
      throw new Error("Invalid provider");
    return p;
  }
  if (host.getAttribute("geocoding-provider") !== "nominatim")
    throw new Error("No provider selected");
  return createNominatimProvider(
    JSON.parse(host.getAttribute("geocoding-options") ?? "{}"),
  );
}

export function mountGeocoding(host: Host, lifetime: AbortSignal): void {
  const panel = document.createElement("section");
  panel.className = "geokit-geocoding";
  panel.setAttribute("part", "geocoding");
  // Static template only. All provider, option and query strings use DOM text/attribute setters.
  panel.innerHTML = `<style>
    .geokit-geocoding { position:absolute; z-index:1001; top:.5rem; left:50%; transform:translateX(-50%); box-sizing:border-box; width:min(22rem,calc(100% - 6rem)); max-height:calc(100% - 1rem); overflow:auto; padding:.4rem; border-radius:.25rem; background:var(--geokit-geocoding-bg,white); color:var(--geokit-geocoding-color,#222); font: 1rem/1.3 system-ui; }
    .geokit-geocoding form { display:flex; } .geokit-geocoding input { flex:1; min-width:0; font:inherit; }
    .geokit-geocoding ul { margin:0; padding:0; list-style:none; } .geokit-geocoding li button { width:100%; text-align:start; overflow-wrap:anywhere; } .geokit-geocoding small a { color:inherit; }
  </style>
  <form role="search" aria-label="Place search" autocomplete="off">
    <input type="search" aria-label="Search places" required><button type="submit">Search</button>
  </form>
  <div role="status" aria-live="polite"></div><ul aria-label="Search results"></ul><small></small>`;
  const form = panel.querySelector("form")!,
    input = panel.querySelector("input")!,
    list = panel.querySelector("ul")!,
    credit = panel.querySelector("small")!,
    status = panel.querySelector("[role=status]")!;
  input.placeholder =
    host.getAttribute("geocoding-placeholder") ?? "Search places";
  host.shadowRoot!.append(panel);
  let request: AbortController | undefined;
  let add: HTMLButtonElement | undefined;
  const clear = () => {
    request?.abort();
    list.replaceChildren();
    add?.remove();
    add = undefined;
    status.textContent = "";
  };
  lifetime.addEventListener(
    "abort",
    () => {
      clear();
      panel.remove();
    },
    { once: true },
  );
  const error = (
    code: GeocodingErrorDetail["code"],
    message: string,
    query?: string,
  ) => {
    status.textContent = message;
    host.dispatchEvent(
      new CustomEvent(GeoKitEvent.GeocodingError, {
        detail: { code, query } satisfies GeocodingErrorDetail,
      }),
    );
  };
  let provider: GeocodingProvider;
  let source: { text: string; url?: string };
  try {
    provider = configuredProvider(host);
    source = { text: provider.attribution };
    credit.textContent = source.text;
    if (provider.attributionUrl) {
      const url = new URL(provider.attributionUrl);
      if (
        !["https:", "http:"].includes(url.protocol) ||
        url.username ||
        url.password
      )
        throw new Error("Invalid attribution URL");
      const link = document.createElement("a");
      source.url = url.href;
      link.href = url.href;
      link.textContent = provider.attribution;
      credit.replaceChildren(link);
    }
  } catch {
    input.disabled = true;
    form.querySelector("button")!.disabled = true;
    form.onsubmit = (e) => e.preventDefault();
    error(
      "configuration",
      "Configure a search provider and endpoint to search.",
    );
    return;
  }
  function createAddButton(
    result: GeocodingResult,
    query: string,
    signal: AbortSignal,
  ) {
    const geometry = result.geometry;
    if (!geometry || host.readOnly || !host.hasAttribute("geocoding-ingest"))
      return;
    const action = document.createElement("button");
    action.type = "button";
    action.textContent = "Add to map";
    const current = () => !signal.aborted && add === action;
    action.onclick = async () => {
      if (!current() || action.disabled) return;
      action.disabled = true;
      try {
        // The ingest hook can replace the whole collection; validate its output before appending.
        const featureIds = await host.importGeoJSON(
          {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                properties: {
                  name: result.label,
                  attribution: source.text,
                  [CREDIT_KEY]: [{ ...source }],
                },
                geometry: structuredClone(geometry),
              },
            ],
          },
          { behavior: "add", validate: true },
        );
        if (!featureIds.length) throw new Error("No features added");
        // A completed write belongs to the host, even if the search panel has changed.
        host.dispatchEvent(
          new CustomEvent(GeoKitEvent.GeocodingAdded, {
            detail: { featureIds } satisfies GeocodingAddedDetail,
          }),
        );
        if (current()) status.textContent = "Added to map.";
      } catch {
        action.disabled = false;
        if (current()) error("add", "Could not add this result.", query);
      }
    };
    return action;
  }

  function renderResult(
    result: GeocodingResult,
    query: string,
    signal: AbortSignal,
  ) {
    const li = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = result.label;
    button.setAttribute("aria-pressed", "false");
    li.append(button);
    list.append(li);
    let action: HTMLButtonElement | undefined;
    button.addEventListener(
      "click",
      () => {
        if (signal.aborted) return;
        list
          .querySelector("[aria-pressed=true]")
          ?.setAttribute("aria-pressed", "false");
        button.setAttribute("aria-pressed", "true");
        add?.remove();
        action ??= createAddButton(result, query, signal);
        add = action;
        if (action) credit.before(action);
        status.textContent = `Selected: ${result.label}`;
        void host.setView(result.latitude, result.longitude).catch(() => {
          if (!signal.aborted && button.getAttribute("aria-pressed") === "true")
            error("center", "Could not center the map.", query);
        });
      },
      { signal },
    );
  }

  input.addEventListener("input", clear, { signal: lifetime });
  form.addEventListener(
    "submit",
    async (e) => {
      e.preventDefault();
      clear();
      const query = input.value.trim();
      if (!query) return;
      request = new AbortController();
      const { signal } = request;
      status.textContent = "Searching…";
      host.dispatchEvent(
        new CustomEvent(GeoKitEvent.GeocodingStart, {
          detail: { query } satisfies GeocodingStartDetail,
        }),
      );
      if (signal.aborted) return;
      try {
        const rows = await provider.search(query, { signal });
        if (signal.aborted) return;
        const results = rows
          .map(normalizeResult)
          .filter((r): r is GeocodingResult => r !== null);
        for (const result of results) renderResult(result, query, signal);
        status.textContent = results.length
          ? `${results.length} results.`
          : "No results.";
        host.dispatchEvent(
          new CustomEvent(GeoKitEvent.GeocodingResults, {
            detail: {
              query,
              results: structuredClone(results),
            } satisfies GeocodingResultsDetail,
          }),
        );
      } catch {
        if (!signal.aborted)
          error("search", "Search failed. You can submit again.", query);
      }
    },
    { signal: lifetime },
  );
}
