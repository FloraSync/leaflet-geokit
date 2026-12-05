import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// A demo must never wire a grower's address to the shared public geocoder.
// The core demo demonstrates the component using a local place catalog.
const demos = [
  "index.html",
  "external.html",
  "preact.html",
  "preact-bundled.html",
  "react.html",
  "react-bundled.html",
];

describe("development demo search policy", () => {
  it.each(demos)("%s has no hard-coded public Nominatim endpoint", (file) => {
    const html = readFileSync(resolve(file), "utf8");
    expect(/nominatim\.openstreetmap\.org/i.test(html)).toBe(false);
  });
});
