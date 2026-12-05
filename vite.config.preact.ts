import { defineConfig } from "vite";
import { geocodingChunk } from "./vite.config.geocoding";
import { visualizer } from "rollup-plugin-visualizer";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const analyzeEnabled = process.env.BUNDLE_ANALYZE === "1";
const analyzeReport =
  process.env.BUNDLE_ANALYZE_REPORT ?? "dist/stats/preact.html";

export default defineConfig({
  plugins: [
    geocodingChunk(".."),
    ...(analyzeEnabled
      ? [
          visualizer({
            filename: analyzeReport,
            gzipSize: true,
            brotliSize: true,
            open: false,
          }),
        ]
      : []),
  ],
  build: {
    target: "es2019",
    sourcemap: true,
    outDir: "dist/preact",
    emptyOutDir: false,
    lib: {
      entry: resolve(__dirname, "src/preact/index.tsx"),
      name: "LeafletGeoKitPreact",
      fileName: () => "index.js",
      formats: ["es"],
    },
    rollupOptions: {
      external: [
        "preact",
        "preact/hooks",
        "preact/jsx-runtime",
        "leaflet",
        "leaflet-draw",
        "leaflet-ruler",
      ],
      output: {
        globals: {},
      },
    },
  },
  resolve: {
    alias: {
      "@src": resolve(__dirname, "src"),
    },
  },
});
