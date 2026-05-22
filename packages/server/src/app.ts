import { randomBytes } from "node:crypto";
import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import {
  ClaudeCodeAdapter,
  CodexAdapter,
  CursorAdapter,
  GlobalSkillsAdapter,
  WorkBuddyAdapter,
} from "@ai-platform-manager/adapters";
import { PlatformManager } from "@ai-platform-manager/core";

import { registerPlatformApplyRoutes } from "./routes/platform-apply.js";
import { registerChangeRoutes } from "./routes/changes.js";
import { registerPlatformDetailsRoutes } from "./routes/platform-details.js";
import { registerPlatformMigrationRoutes } from "./routes/platform-migrations.js";
import { registerPlatformsRoutes } from "./routes/platforms.js";
import { ChangeStore } from "./services/change-store.js";
import { MigrationAcceptanceService } from "./services/migration-acceptance-service.js";

export const SESSION_HEADER_NAME = "x-agentdeck-session";

const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
] as const;

function getAllowedOrigins() {
  const configuredOrigins = (process.env.AGENTDECK_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);

  return new Set([...DEFAULT_ALLOWED_ORIGINS, ...configuredOrigins]);
}

function createSessionToken() {
  return randomBytes(32).toString("base64url");
}

const platformManager = new PlatformManager([
  new CursorAdapter(),
  new CodexAdapter(),
  new GlobalSkillsAdapter(),
  new ClaudeCodeAdapter(),
  new WorkBuddyAdapter(),
]);
const changeStore = new ChangeStore();

function registerSessionRoutes(app: FastifyInstance, sessionToken: string) {
  app.get("/session", async (_request, reply) => {
    reply.header("cache-control", "no-store");

    return {
      token: sessionToken,
      headerName: SESSION_HEADER_NAME,
    };
  });
}

function registerAllPlatformRoutes(
  app: FastifyInstance,
  sessionToken: string,
  acceptanceService: MigrationAcceptanceService,
) {
  registerSessionRoutes(app, sessionToken);
  registerPlatformsRoutes(app, platformManager);
  registerPlatformDetailsRoutes(app, platformManager);
  registerPlatformApplyRoutes(app, platformManager);
  registerPlatformMigrationRoutes(app, platformManager);
  registerChangeRoutes(app, { platformManager, changeStore, acceptanceService });
}

export function buildApp() {
  const allowedOrigins = getAllowedOrigins();
  const sessionToken = createSessionToken();
  const acceptanceService = new MigrationAcceptanceService({ platformManager });
  const app = Fastify();

  app.register(cors, {
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["content-type", SESSION_HEADER_NAME],
    origin(origin, callback) {
      if (origin === undefined || allowedOrigins.has(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
  });

  app.addHook("preHandler", async (request, reply) => {
    if (request.method === "GET" || request.method === "HEAD" || request.method === "OPTIONS") {
      return;
    }

    const token = request.headers[SESSION_HEADER_NAME];
    const normalizedToken = Array.isArray(token) ? token[0] : token;

    if (normalizedToken === sessionToken) {
      return;
    }

    return reply.code(403).send({
      message: "Missing or invalid AgentDeck session token.",
    });
  });

  app.get("/health", async () => ({ ok: true }));

  registerAllPlatformRoutes(app, sessionToken, acceptanceService);

  app.register(
    async (prefixedApp) => {
      registerAllPlatformRoutes(prefixedApp, sessionToken, acceptanceService);
    },
    { prefix: "/api" },
  );

  return app;
}
