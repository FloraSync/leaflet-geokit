import { afterEach, expect, it, vi } from "vitest";
import "@src/index";
import type { LeafletDrawMapElement } from "@src/index";

const match = {
  label: "Farm",
  latitude: 39,
  longitude: -104,
  geometry: { type: "Point" as const, coordinates: [-104, 39] },
};
const fetcher = vi.fn();
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  fetcher.mockReset();
});

async function mount() {
  vi.stubGlobal("fetch", fetcher);
  const el = document.createElement("leaflet-geokit") as LeafletDrawMapElement;
  el.setAttribute("tile-url", "data:image/png;base64,");
  el.setAttribute("log-level", "silent");
  document.body.append(el);
  await vi.waitFor(() => expect(el.status.ready).toBe(true));
  return el;
}
async function form(el: LeafletDrawMapElement) {
  await vi.waitFor(() =>
    expect(el.shadowRoot!.querySelector('form[role="search"]')).not.toBeNull(),
  );
  return el.shadowRoot!.querySelector<HTMLFormElement>('form[role="search"]')!;
}
function submit(f: HTMLFormElement, q: string) {
  f.querySelector("input")!.value = q;
  f.dispatchEvent(new Event("submit", { cancelable: true }));
}

it("stays off until enabled, then fails closed without an explicit provider/endpoint", async () => {
  const el = await mount();
  expect(el.shadowRoot!.querySelector("form")).toBeNull();
  el.setAttribute("geocoding", "");
  const f = await form(el);
  expect(f.querySelector("button")!.disabled).toBe(true);
  submit(f, "private");
  expect(fetcher).not.toHaveBeenCalled();
});

it("renders only valid custom rows; detached events cannot change the selection or append twice", async () => {
  const el = await mount();
  const search = vi.fn().mockResolvedValue([
    match,
    { ...match, latitude: 91 },
    { ...match, geometry: { type: "Point", coordinates: [181, 0] } },
    {
      ...match,
      geometry: { type: "Feature", properties: {}, geometry: match.geometry },
    },
    { ...match, longitude: null },
    { ...match, label: "  " },
  ]);
  el.geocodingProvider = { attribution: "Fixture", search };
  el.setAttribute("geocoding", "");
  el.setAttribute("geocoding-ingest", "");
  const f = await form(el);
  const root = el.shadowRoot!;
  el.addEventListener("leaflet-geokit:geocoding-results", (e) => {
    const { results } = (e as CustomEvent).detail;
    expect(results).toHaveLength(1);
    results[0].latitude = 89;
    results[0].geometry.coordinates[0] = 0;
  });
  submit(f, " farm ");
  await vi.waitFor(() =>
    expect(root.querySelector("li button")?.textContent).toBe("Farm"),
  );
  expect(search).toHaveBeenCalledWith("farm", {
    signal: expect.any(AbortSignal),
  });
  const added = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-added", added);
  const result = root.querySelector<HTMLButtonElement>("li button")!;
  result.click();
  expect(added).not.toHaveBeenCalled();
  expect(el.latitude).toBe(39);
  expect((await el.getGeoJSON()).features).toEqual([]);
  const add = Array.from(root.querySelectorAll("button")).find(
    (b) => b.textContent === "Add to map",
  )!;
  add.click();
  add.click();
  await vi.waitFor(async () =>
    expect((await el.getGeoJSON()).features.map((x) => x.geometry)).toEqual([
      match.geometry,
    ]),
  );
  await vi.waitFor(() => expect(added).toHaveBeenCalledTimes(1));
  expect(added.mock.calls[0][0].detail.featureIds).toEqual(
    (await el.getGeoJSON()).features.map((f) => f.id),
  );
});

it("aborts replaced work even when providers ignore cancellation; drops retained controls on disable", async () => {
  const el = await mount();
  const resolvers: ((rows: unknown[]) => void)[] = [];
  const signals: AbortSignal[] = [];
  el.geocodingProvider = {
    attribution: "Fixture",
    search: vi.fn((_q, { signal }) => {
      signals.push(signal);
      return new Promise<any[]>((resolve) => resolvers.push(resolve));
    }),
  };
  el.setAttribute("geocoding", "");
  let f = await form(el);
  submit(f, "old");
  submit(f, "new");
  expect(signals[0].aborted).toBe(true);
  resolvers[1]([match]);
  resolvers[0]([{ ...match, label: "Old" }]);
  await vi.waitFor(() =>
    expect(el.shadowRoot!.querySelector("li button")?.textContent).toBe("Farm"),
  );
  const old = el.shadowRoot!.querySelector<HTMLButtonElement>("li button")!;
  submit(f, "pending");
  el.geocodingProvider = {
    attribution: "Other",
    search: vi.fn().mockResolvedValue([]),
  };
  expect(signals[2].aborted).toBe(true);
  resolvers[2]([match]);
  f = await form(el);
  submit(f, "empty");
  await vi.waitFor(() =>
    expect(
      f.parentElement!.querySelector("[role=status]")!.textContent,
    ).toContain("No results"),
  );
  el.removeAttribute("geocoding");
  old.click();
  expect(el.latitude).toBe(0);
  expect(el.shadowRoot!.querySelector("form")).toBeNull();
});

it("disconnect aborts immediately; a same-turn reconnect remounts exactly one working control", async () => {
  const el = await mount();
  let reject!: (error: Error) => void;
  let signal!: AbortSignal;
  const search = vi.fn((_q: string, ctx: { signal: AbortSignal }) => {
    signal = ctx.signal;
    return new Promise<never>((_, rej) => (reject = rej));
  });
  el.geocodingProvider = { attribution: "Fixture", search };
  el.setAttribute("geocoding", "");
  const errors = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-error", errors);
  const original = await form(el);
  submit(original, "old");
  el.remove();
  document.body.append(el);
  expect(signal.aborted).toBe(true);
  reject(new Error("late"));
  const fresh = await form(el);
  expect(fresh).not.toBe(original);
  submit(fresh, "new");
  reject(new Error("current"));
  await vi.waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
  expect(errors.mock.calls[0][0].detail).toEqual({
    code: "search",
    query: "new",
  });
  expect(el.shadowRoot!.querySelectorAll('form[role="search"]')).toHaveLength(
    1,
  );
});

it("a failed Add can be retried after reselecting the result while it was pending", async () => {
  const el = await mount();
  const added = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-added", added);
  let reject!: () => void;
  vi.spyOn(el, "importGeoJSON").mockImplementation(
    () => new Promise((_, rej) => (reject = rej)),
  );
  el.geocodingProvider = {
    attribution: "Fixture",
    search: async () => [match],
  };
  el.setAttribute("geocoding", "");
  el.setAttribute("geocoding-ingest", "");
  const f = await form(el);
  const panel = f.parentElement!;
  submit(f, "parcel");
  await vi.waitFor(() => expect(panel.querySelector("li button")).toBeTruthy());
  const result = panel.querySelector<HTMLButtonElement>("li button")!;
  const action = () =>
    Array.from(panel.querySelectorAll("button")).find(
      (b) => b.textContent === "Add to map",
    )!;
  result.click();
  action().click();
  result.click();
  expect(action().disabled).toBe(true);
  reject();
  await vi.waitFor(() => expect(action().disabled).toBe(false));
  expect(added).not.toHaveBeenCalled();
});

it("a late Add completion cannot change the UI for the edited query", async () => {
  const el = await mount();
  let reject!: (error: Error) => void;
  vi.spyOn(el, "importGeoJSON").mockImplementation(
    () => new Promise((_, rej) => (reject = rej)),
  );
  el.geocodingProvider = {
    attribution: "Fixture",
    search: vi.fn().mockResolvedValue([match]),
  };
  el.setAttribute("geocoding", "");
  el.setAttribute("geocoding-ingest", "");
  const f = await form(el);
  const panel = f.parentElement!;
  const errors = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-error", errors);
  submit(f, "first");
  await vi.waitFor(() => expect(panel.querySelector("li button")).toBeTruthy());
  panel.querySelector<HTMLButtonElement>("li button")!.click();
  const action = Array.from(panel.querySelectorAll("button")).find(
    (b) => b.textContent === "Add to map",
  )!;
  action.click();
  const input = f.querySelector("input")!;
  input.value = "second";
  input.dispatchEvent(new Event("input"));
  reject(new Error("late"));
  await Promise.resolve();
  await Promise.resolve();
  expect(panel.querySelector("[role=status]")!.textContent).toBe("");
  expect(action.isConnected).toBe(false);
  expect(errors).not.toHaveBeenCalled();
});

it.each([true, false])(
  "no Add action for read-only maps or center-only results (read-only: %s)",
  async (readOnly) => {
    const el = await mount();
    el.readOnly = readOnly;
    el.setAttribute("geocoding-ingest", "");
    el.geocodingProvider = {
      attribution: "Fixture",
      search: async () => [
        readOnly ? match : { ...match, geometry: undefined },
      ],
    };
    el.setAttribute("geocoding", "");
    const f = await form(el);
    submit(f, "Farm");
    const panel = f.parentElement!;
    await vi.waitFor(() =>
      expect(panel.querySelector("li button")).toBeTruthy(),
    );
    panel.querySelector<HTMLButtonElement>("li button")!.click();
    expect(el.latitude).toBe(match.latitude);
    expect(panel.textContent).not.toContain("Add to map");
  },
);

it("publishes a completed Add after a query edit without overwriting the new UI", async () => {
  const el = await mount();
  el.geocodingProvider = {
    attribution: "Catalog",
    search: async () => [match],
  };
  el.setAttribute("geocoding", "");
  el.setAttribute("geocoding-ingest", "");
  const f = await form(el),
    panel = f.parentElement!;
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const importGeoJSON = el.importGeoJSON.bind(el);
  vi.spyOn(el, "importGeoJSON").mockImplementation(async (...args) => {
    const ids = await importGeoJSON(...args);
    await pending;
    return ids;
  });
  const added = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-added", added);
  submit(f, "first");
  await vi.waitFor(() => expect(panel.querySelector("li button")).toBeTruthy());
  panel.querySelector<HTMLButtonElement>("li button")!.click();
  Array.from(panel.querySelectorAll("button"))
    .find((b) => b.textContent === "Add to map")!
    .click();
  const input = f.querySelector("input")!;
  input.value = "next";
  input.dispatchEvent(new Event("input"));
  expect(added).not.toHaveBeenCalled();
  release();
  await vi.waitFor(() => expect(added).toHaveBeenCalledTimes(1));
  expect(panel.querySelector("[role=status]")?.textContent).toBe("");
});

it("never submits on config errors, blank input or a start listener disabling search", async () => {
  const el = await mount(),
    errors = vi.fn();
  el.addEventListener("leaflet-geokit:geocoding-error", errors);
  el.setAttribute("geocoding-provider", "nominatim");
  el.setAttribute("geocoding-options", "{");
  el.setAttribute("geocoding", "");
  await form(el);
  expect(errors.mock.calls[0][0].detail.code).toBe("configuration");
  const search = vi.fn();
  el.geocodingProvider = { attribution: "Fixture", search };
  const f = await form(el);
  submit(f, "   ");
  el.addEventListener("leaflet-geokit:geocoding-start", () =>
    el.removeAttribute("geocoding"),
  );
  submit(f, "cancel");
  expect(search).not.toHaveBeenCalled();
  expect(fetcher).not.toHaveBeenCalled();
});
