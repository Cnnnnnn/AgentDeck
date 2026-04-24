import { existsSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { resolve } from "node:path";
import { app as electronApp, BrowserWindow, shell } from "electron";
import fastifyStatic from "@fastify/static";
import { buildApp } from "@ai-platform-manager/server/app";

const SERVER_HOST = "127.0.0.1";

const currentDir = process.cwd();
const webDistPath = electronApp.isPackaged
  ? resolve(process.resourcesPath, "web-dist")
  : resolve(currentDir, "../web/dist");

let appServer: ReturnType<typeof buildApp> | null = null;

function isApiPath(pathname: string) {
  return (
    pathname.startsWith("/health") ||
    pathname.startsWith("/platforms") ||
    pathname.startsWith("/api/") ||
    pathname === "/api"
  );
}

async function startDesktopServer() {
  if (!existsSync(webDistPath)) {
    throw new Error(
      [
        "Web build output not found.",
        `Expected: ${webDistPath}`,
        "Please run: pnpm app:build",
      ].join(" "),
    );
  }

  const server = buildApp();
  appServer = server;

  await server.register(fastifyStatic, {
    root: webDistPath,
    prefix: "/",
  });

  server.get("/", async (_request, reply) => {
    return reply.type("text/html").sendFile("index.html");
  });

  server.setNotFoundHandler((request, reply) => {
    if (request.method !== "GET" || isApiPath(request.url)) {
      reply.code(404);
      return { message: "Not found" };
    }

    return reply.type("text/html").sendFile("index.html");
  });

  await server.listen({ host: SERVER_HOST, port: 0 });

  const address = server.server.address();

  if (!address || typeof address === "string") {
    throw new Error("Failed to resolve desktop server address.");
  }

  return `http://${SERVER_HOST}:${(address as AddressInfo).port}`;
}

async function stopDesktopServer() {
  if (!appServer) {
    return;
  }

  try {
    await appServer.close();
  } finally {
    appServer = null;
  }
}

async function createMainWindow(url: string) {
  const window = new BrowserWindow({
    width: 1480,
    height: 960,
    minWidth: 1200,
    minHeight: 780,
    show: false,
    backgroundColor: "#f5f7fb",
    title: "AgentDeck",
    webPreferences: {
      contextIsolation: true,
    },
  });

  window.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    void shell.openExternal(targetUrl);
    return { action: "deny" };
  });

  await window.loadURL(url);

  window.once("ready-to-show", () => {
    window.show();
  });

  return window;
}

electronApp.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    electronApp.quit();
  }
});

electronApp.on("before-quit", () => {
  void stopDesktopServer();
});

void electronApp.whenReady().then(async () => {
  const url = await startDesktopServer();
  await createMainWindow(url);

  electronApp.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createMainWindow(url);
    }
  });
});
