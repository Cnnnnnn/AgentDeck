#!/usr/bin/env node

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const packageJson = JSON.parse(
  readFileSync(resolve(repoRoot, "package.json"), "utf8"),
);

const strict = process.argv.slice(2).includes("--strict");
const expectedArtifactPaths = [
  "packages/desktop/release/mac-arm64/AgentDeck.app",
  "packages/desktop/release/mac-x64/AgentDeck.app",
  "packages/desktop-tauri/src-tauri/target/release/bundle/dmg",
];

const artifacts = expectedArtifactPaths.map((artifactPath) => ({
  path: artifactPath,
  exists: existsSync(resolve(repoRoot, artifactPath)),
}));

const present = artifacts.filter((artifact) => artifact.exists).length;
const missing = artifacts.length - present;

const report = {
  name: packageJson.name,
  version: packageJson.version,
  strict,
  artifacts,
  summary: {
    checked: artifacts.length,
    present,
    missing,
  },
};

console.log(JSON.stringify(report, null, 2));

if (strict && missing > 0) {
  process.exitCode = 1;
}
