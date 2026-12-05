import { afterEach, expect, it, vi } from "vitest";
import { createNominatimProvider } from "@src/geocoding";
const signal = new AbortController().signal;
afterEach(() => vi.unstubAllGlobals());
it.each([
  "",
  " ",
  "data:text/plain,hi",
  "https://user:pass@fixture.invalid/search",
])("rejects an unsafe or missing endpoint (%s)", (endpoint) => {
  expect(() => createNominatimProvider({ endpoint })).toThrow();
});
it("accepts only decimal coordinates and structurally valid WGS84 geometry", async () => {
  const row = { display_name: " Farm ", lat: "-0.25", lon: "180" };
  const fetcher = vi.fn().mockResolvedValue(
    Response.json([
      row,
      ...[null, false, "", " ", [], "1abc", "0x01", "91", "Infinity"].map(
        (lat) => ({ ...row, lat }),
      ),
      { ...row, geojson: { type: "Polygon", coordinates: [] } },
      { ...row, geojson: { type: "Point", coordinates: [181, 0] } },
      {
        ...row,
        geojson: {
          type: "Feature",
          geometry: { type: "Point", coordinates: [0, 0] },
          properties: null,
        },
      },
    ]),
  );
  vi.stubGlobal("fetch", fetcher);
  const provider = createNominatimProvider({
    endpoint: "https://fixture.invalid/search?lang=en",
  });
  expect(await provider.search("A & B", { signal })).toEqual([
    { label: "Farm", latitude: -0.25, longitude: 180 },
  ]);
  const [url, init] = fetcher.mock.calls[0];
  expect(new URL(url).searchParams.get("q")).toBe("A & B");
  expect(new URL(url).searchParams.get("lang")).toBe("en");
  expect(init).toMatchObject({
    signal,
    credentials: "omit",
    redirect: "error",
  });
});
it("rejects failed/malformed responses without retrying", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", fetcher);
  const provider = createNominatimProvider({
    endpoint: "https://fixture.invalid/search",
  });
  await expect(provider.search("one", { signal })).rejects.toThrow();
  await expect(provider.search("two", { signal })).rejects.toThrow();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
