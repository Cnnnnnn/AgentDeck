import { cp, mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const workspaceRoot = resolve(__dirname, "../../..");
const runtimeRoot = resolve(
  workspaceRoot,
  "packages/desktop-tauri/src-tauri/runtime/node-runtime",
);

const RUNTIME_PACKAGES = [
  { packageName: "@ai-platform-manager/cli", packageDir: "cli" },
  { packageName: "@ai-platform-manager/adapters", packageDir: "adapters" },
  { packageName: "@ai-platform-manager/core", packageDir: "core" },
];

function getScopedPackageRuntimePath(packageName) {
  const [scope, name] = packageName.split("/");
  return resolve(runtimeRoot, "node_modules", scope, name);
}

async function copyPackageRuntime({ packageName, packageDir }) {
  const sourceDist = resolve(workspaceRoot, "packages", packageDir, "dist");
  const targetPackageRoot = getScopedPackageRuntimePath(packageName);

  await mkdir(targetPackageRoot, { recursive: true });
  await cp(sourceDist, resolve(targetPackageRoot, "dist"), { recursive: true });
  await writeFile(
    resolve(targetPackageRoot, "package.json"),
    `${JSON.stringify(
      {
        name: packageName,
        private: true,
        type: "module",
        main: "dist/index.js",
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
}

async function run() {
  await rm(runtimeRoot, { recursive: true, force: true });
  await mkdir(runtimeRoot, { recursive: true });

  for (const runtimePackage of RUNTIME_PACKAGES) {
    await copyPackageRuntime(runtimePackage);
  }

  await writeFile(
    resolve(runtimeRoot, "README.runtime.txt"),
    [
      "Generated runtime assets for Tauri app.",
      "Do not edit manually.",
      "",
      "Source: packages/{cli,adapters,core}/dist",
    ].join("\n"),
    "utf8",
  );
}

run().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[prepare-tauri-runtime] ${message}`);
  process.exitCode = 1;
});
