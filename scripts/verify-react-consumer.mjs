import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

// Install the real archive with peer resolution enabled. Do not inherit the
// project's legacy-peer-deps setting, reuse its node_modules or run lifecycle hooks.
export async function reactConsumer(archive, major) {
  const dir = mkdtempSync(join(tmpdir(), `geokit-react-${major}-`));
  const rootLock = JSON.parse(
    readFileSync(new URL("../package-lock.json", import.meta.url)),
  );
  const locked = (name) => rootLock.packages[`node_modules/${name}`].version;
  const peers =
    major === 18
      ? {
          react: "18.3.1",
          "react-dom": "18.3.1",
          "@types/react": "18.3.32",
          "@types/react-dom": "18.3.7",
        }
      : Object.fromEntries(
          ["react", "react-dom", "@types/react", "@types/react-dom"].map(
            (name) => [name, locked(name)],
          ),
        );
  try {
    for (const version of Object.values(peers))
      assert.equal(Number(version.split(".")[0]), major);
    const name = "@florasync/leaflet-geokit";
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        private: true,
        type: "module",
        dependencies: {
          [name]: `file:${resolve(archive)}`,
          ...peers,
          "@types/leaflet-draw": locked("@types/leaflet-draw"),
          "@types/leaflet": locked("@types/leaflet"),
        },
      }),
    );
    execFileSync(
      "npm",
      [
        "install",
        "--ignore-scripts",
        "--strict-peer-deps",
        "--legacy-peer-deps=false",
        "--no-audit",
        "--no-fund",
        "--registry=https://registry.npmjs.org",
      ],
      { cwd: dir, stdio: "inherit" },
    );
    const installed = JSON.parse(
      readFileSync(join(dir, "node_modules", name, "package.json")),
    );
    for (const peer of ["react", "react-dom"])
      assert.equal(installed.peerDependenciesMeta[peer].optional, true);
    copyFileSync(
      new URL("./fixtures/react-consumer.tsx", import.meta.url),
      join(dir, "app.tsx"),
    );
    execFileSync(
      process.execPath,
      [
        fileURLToPath(
          new URL("../node_modules/typescript/bin/tsc", import.meta.url),
        ),
        "--noEmit",
        "--strict",
        "--module",
        "NodeNext",
        "--target",
        "ES2022",
        "--jsx",
        "react-jsx",
        "app.tsx",
      ],
      { cwd: dir, stdio: "inherit" },
    );
    // Build the host against its own installed package and public runtime
    // entrypoints. React 19 does not ship the legacy UMD scripts.
    const entry = join(dir, "app.mjs");
    writeFileSync(
      entry,
      `
      export { default as React } from "react";
      export { createRoot } from "react-dom/client";
      export { default as MapWidget } from "@florasync/leaflet-geokit/react-bundled";
    `,
    );
    const [result] = await build({
      root: dir,
      configFile: false,
      logLevel: "warn",
      define: { "process.env.NODE_ENV": '"production"' },
      build: {
        write: false,
        lib: { entry, formats: ["es"], fileName: () => "app.js" },
      },
    });
    const chunks = new Map(
      result.output
        .filter((item) => item.type === "chunk")
        .map((item) => [`/consumer/${item.fileName}`, item.code]),
    );
    assert.ok(chunks.has("/consumer/app.js"));
    console.log(
      `Fresh packed React ${peers.react} / React DOM ${peers["react-dom"]}: strict peers and JSX for both shims passed.`,
    );
    return chunks;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
