import { spawn, type ChildProcess } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const BACKEND_HOST = "127.0.0.1";
const BACKEND_PORT = 3000;
const BACKEND_BASE_URL = `http://${BACKEND_HOST}:${BACKEND_PORT}`;
const BACKEND_HEALTH_URL = `${BACKEND_BASE_URL}/health`;

function sleep(ms: number) {
  return new Promise((resolvePromise) => {
    setTimeout(resolvePromise, ms);
  });
}

async function isBackendHealthy() {
  try {
    const response = await fetch(BACKEND_HEALTH_URL);
    return response.ok;
  } catch {
    return false;
  }
}

async function waitForBackendReady(timeoutMs: number, intervalMs: number) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (await isBackendHealthy()) {
      return true;
    }

    await sleep(intervalMs);
  }

  return false;
}

function autoStartBackendPlugin(): Plugin {
  let backendProcess: ChildProcess | null = null;
  let ownsBackendProcess = false;
  let startupPromise: Promise<void> | null = null;

  const stopOwnedBackend = () => {
    if (!backendProcess || !ownsBackendProcess || backendProcess.killed) {
      return;
    }

    backendProcess.kill("SIGTERM");
  };

  const ensureBackend = async () => {
    if (await isBackendHealthy()) {
      return;
    }

    if (!backendProcess) {
      const webDir = dirname(fileURLToPath(import.meta.url));
      const workspaceRoot = resolve(webDir, "..", "..");
      const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";

      backendProcess = spawn(
        pnpmCommand,
        ["--filter", "@ai-platform-manager/server", "start"],
        {
          cwd: workspaceRoot,
          stdio: "inherit",
          env: {
            ...process.env,
            HOST: BACKEND_HOST,
            PORT: String(BACKEND_PORT),
          },
        },
      );
      ownsBackendProcess = true;
      backendProcess.once("exit", () => {
        backendProcess = null;
        ownsBackendProcess = false;
      });
    }

    const isReady = await waitForBackendReady(20_000, 400);

    if (!isReady) {
      stopOwnedBackend();
      throw new Error("Auto-start backend timed out: http://127.0.0.1:3000/health");
    }
  };

  return {
    name: "ai-platform-manager-auto-start-backend",
    apply: "serve",
    configureServer(server) {
      if (!startupPromise) {
        startupPromise = ensureBackend();
        startupPromise.catch((error: unknown) => {
          const message = error instanceof Error ? error.message : String(error);
          server.config.logger.error(`[auto-backend] ${message}`);
        });
      }

      server.httpServer?.once("close", () => {
        stopOwnedBackend();
      });
    },
    closeBundle() {
      stopOwnedBackend();
    },
  };
}

export default defineConfig({
  plugins: [react(), autoStartBackendPlugin()],
  server: {
    proxy: {
      "/api": {
        target: BACKEND_BASE_URL,
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
