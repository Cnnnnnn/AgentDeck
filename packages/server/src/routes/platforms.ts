import type { FastifyInstance } from "fastify";
import type { PlatformManager } from "@ai-platform-manager/core";

export function registerPlatformsRoutes(
  app: FastifyInstance,
  platformManager: PlatformManager,
) {
  app.get("/platforms", async () => {
    return platformManager.listPlatforms();
  });
}
