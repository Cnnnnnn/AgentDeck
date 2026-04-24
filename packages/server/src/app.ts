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
import { registerPlatformDetailsRoutes } from "./routes/platform-details.js";
import { registerPlatformMigrationRoutes } from "./routes/platform-migrations.js";
import { registerPlatformsRoutes } from "./routes/platforms.js";

const LOCAL_DEV_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

const platformManager = new PlatformManager([
  new CursorAdapter(),
  new CodexAdapter(),
  new GlobalSkillsAdapter(),
  new ClaudeCodeAdapter(),
  new WorkBuddyAdapter(),
]);

function registerAllPlatformRoutes(app: FastifyInstance) {
  registerPlatformsRoutes(app, platformManager);
  registerPlatformDetailsRoutes(app, platformManager);
  registerPlatformApplyRoutes(app, platformManager);
  registerPlatformMigrationRoutes(app, platformManager);
}

export function buildApp() {
  const app = Fastify();

  app.register(cors, {
    origin(origin, callback) {
      if (origin === undefined || LOCAL_DEV_ORIGIN_PATTERN.test(origin)) {
        callback(null, true);
        return;
      }

      callback(null, false);
    },
  });

  app.get("/health", async () => ({ ok: true }));

  registerAllPlatformRoutes(app);

  app.register(
    async (prefixedApp) => {
      registerAllPlatformRoutes(prefixedApp);
    },
    { prefix: "/api" },
  );

  return app;
}
