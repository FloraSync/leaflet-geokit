import { expect, test } from "@playwright/test";
import type { LeafletDrawMapElement } from "../src/index";

test("the offline demo centers without saving; provider replacement cancels a pending submit", async ({
  page,
  baseURL,
}) => {
  const unexpected: string[] = [];
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === new URL(baseURL!).origin) return route.continue();
    if (url.hostname.endsWith(".tile.openstreetmap.org"))
      return route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg"/>',
      });
    unexpected.push(url.href);
    return route.abort();
  });
  await page.goto("/");
  const map = page.locator("leaflet-geokit");
  await expect
    .poll(() =>
      map.evaluate((el) => (el as LeafletDrawMapElement).status.ready),
    )
    .toBe(true);
  await page.getByLabel("Search demo places (offline)").check();
  const field = page.getByRole("searchbox", { name: "Search places" });
  await field.fill("demo");
  await field.press("Enter");
  await page.getByRole("button", { name: "Demo farm" }).click();
  expect(
    await map.evaluate((el) => (el as LeafletDrawMapElement).getGeoJSON()),
  ).toMatchObject({ features: [] });
  await map.evaluate((el) => {
    const map = el as LeafletDrawMapElement;
    map.geocodingProvider = {
      attribution: "Slow fixture",
      search: (_query, { signal }) =>
        new Promise((resolve) => {
          el.setAttribute("data-started", "");
          signal.addEventListener("abort", () => {
            el.setAttribute("data-aborted", "");
            resolve([{ label: "Stale", latitude: 0, longitude: 0 }]);
          });
        }),
    };
  });
  await field.fill("old");
  await field.press("Enter");
  await expect(map).toHaveAttribute("data-started", "");
  await map.evaluate((el) => {
    (el as LeafletDrawMapElement).geocodingProvider = {
      attribution: "Replacement",
      search: async () => [{ label: "Current", latitude: 1, longitude: 2 }],
    };
  });
  await expect(map).toHaveAttribute("data-aborted", "");
  await field.fill("new");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Current" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stale" })).toHaveCount(0);
  expect(unexpected).toEqual([]);
});
