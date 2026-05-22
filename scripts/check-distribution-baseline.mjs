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
const { version } = packageJson;
const expectedArtifacts = [
  {
    id: "electron-app",
    label: "Electron app bundle",
    path: "packages/desktop/release/mac/AgentDeck.app",
  },
  {
    id: "electron-dmg-arm64",
    label: "Electron arm64 DMG",
    path: `packages/desktop/release/AgentDeck-${version}-arm64.dmg`,
  },
  {
    id: "electron-zip-arm64",
    label: "Electron arm64 ZIP",
    path: `packages/desktop/release/AgentDeck-${version}-arm64.zip`,
  },
  {
    id: "electron-dmg-x64",
    label: "Electron x64 DMG",
    path: `packages/desktop/release/AgentDeck-${version}-x64.dmg`,
  },
  {
    id: "electron-zip-x64",
    label: "Electron x64 ZIP",
    path: `packages/desktop/release/AgentDeck-${version}-x64.zip`,
  },
  {
    id: "tauri-dmg-arm64",
    label: "Tauri arm64 DMG",
    path: `packages/desktop-tauri/src-tauri/target/release/bundle/dmg/AgentDeck_${version}_aarch64.dmg`,
  },
];

const artifacts = expectedArtifacts.map((artifact) => ({
  ...artifact,
  exists: existsSync(resolve(repoRoot, artifact.path)),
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
