import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

assert.equal(
  process.argv.length,
  3,
  "Usage: verify-preact-peer.mjs <archive.tgz>",
);
const archive = resolve(process.argv[2]);
const name = "@florasync/leaflet-geokit";
// All stable releases in the GHSA-36hm-qxxp-pg3m intervals, the unaffected gaps,
// the original v10 support floor/ceiling, and a framework-free consumer.
const rejected = [
  "10.26.5",
  "10.26.6",
  "10.26.7",
  "10.26.8",
  "10.26.9",
  "10.27.0",
  "10.27.1",
  "10.27.2",
  "10.28.0",
  "10.28.1",
  "10.23.2",
  "11.0.0",
];
const supported = [
  "10.24.0",
  "10.26.4",
  "10.26.10",
  "10.27.3",
  "10.28.2",
  "10.29.8",
  null,
];

function checkHost(version, compatible) {
  const dir = mkdtempSync(join(tmpdir(), "geokit-preact-peer-"));
  try {
    const dependencies = { [name]: `file:${archive}` };
    if (version) dependencies.preact = version;
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ private: true, dependencies }),
    );
    // Resolve manifests only: do not install or execute any host runtime.
    const result = spawnSync(
      "npm",
      [
        "install",
        "--package-lock-only",
        "--ignore-scripts",
        "--strict-peer-deps",
        "--legacy-peer-deps=false",
        "--no-audit",
        "--no-fund",
        "--registry=https://registry.npmjs.org",
      ],
      { cwd: dir, encoding: "utf8" },
    );
    if (result.error) throw result.error;
    if (!compatible) {
      assert.notEqual(
        result.status,
        0,
        `Packed peer unexpectedly accepted preact@${version}`,
      );
      assert.match(result.stderr, /ERESOLVE/);
      assert.ok(
        result.stderr.includes(`Found: preact@${version}`) &&
          result.stderr.includes("peerOptional preact@") &&
          result.stderr.includes(`from ${name}@`),
        result.stderr,
      );
      return;
    }
    assert.equal(result.status, 0, result.stderr);
    const { packages } = JSON.parse(
      readFileSync(join(dir, "package-lock.json")),
    );
    assert.equal(
      packages[`node_modules/${name}`].peerDependenciesMeta.preact.optional,
      true,
    );
    if (version) {
      assert.equal(packages["node_modules/preact"].version, version);
    } else {
      for (const framework of ["preact", "react", "react-dom"]) {
        assert.ok(
          !packages[`node_modules/${framework}`],
          `Unexpected framework: ${framework}`,
        );
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const version of rejected) checkHost(version, false);
for (const version of supported) checkHost(version, true);
console.log(
  `Packed optional Preact peer: rejected ${rejected.join(", ")}; accepted ${supported.filter(Boolean).join(", ")} and no framework.`,
);
