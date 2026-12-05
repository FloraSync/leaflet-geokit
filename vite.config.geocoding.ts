import { defineConfig, type Plugin } from "vite";

// UMD cannot code split. Keep the same native dynamic import in every packaged
// component, relative to its own output directory (no CDN or document-base lookup).
export function geocodingChunk(directory: "." | ".."): Plugin {
  return {
    name: "geokit-geocoding-chunk",
    apply: "build",
    enforce: "pre",
    resolveDynamicImport(id) {
      if (id === "../lib/geocoding-control.js")
        return { id: `${directory}/geocoding-control.js`, external: true };
    },
  };
}

export default defineConfig({
  build: {
    target: "es2019",
    sourcemap: true,
    emptyOutDir: false,
    lib: {
      entry: {
        geocoding: "src/geocoding.ts",
        "geocoding-control": "src/lib/geocoding-control.ts",
      },
      formats: ["es"],
      fileName: (_format, name) => `${name}.js`,
    },
  },
});
