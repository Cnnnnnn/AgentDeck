import type { ExtensionKind, MigrationRequest, PlatformManager } from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

const VALID_KINDS: ExtensionKind[] = ["skill", "mcp"];

function isExtensionKind(value: unknown): value is ExtensionKind {
  return VALID_KINDS.includes(value as ExtensionKind);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isMigrationRequest(value: unknown): value is MigrationRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const body = value as Partial<MigrationRequest>;

  return (
    isNonEmptyString(body.sourcePlatform) &&
    isNonEmptyString(body.targetPlatform) &&
    isExtensionKind(body.kind) &&
    isNonEmptyString(body.itemId)
  );
}

function isKnownMigrationLookupError(error: unknown): error is Error {
  if (!(error instanceof Error)) {
    return false;
  }

  return (
    error.message.startsWith("Unknown platform:") ||
    error.message.startsWith("Unknown skill") ||
    error.message.startsWith("Unknown mcp")
  );
}

export function registerPlatformMigrationRoutes(
  app: FastifyInstance,
  platformManager: PlatformManager,
) {
  app.post("/migrations/plan", async (request, reply) => {
    const body = request.body;

    if (!isMigrationRequest(body)) {
      reply.code(400);

      return {
        message:
          "Request body must include sourcePlatform, targetPlatform, kind ('skill' or 'mcp'), and itemId.",
      };
    }

    try {
      return await platformManager.buildMigrationPlan(body);
    } catch (error) {
      if (isKnownMigrationLookupError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.post("/migrations/apply", async (request, reply) => {
    const body = request.body;

    if (!isMigrationRequest(body)) {
      reply.code(400);

      return {
        message:
          "Request body must include sourcePlatform, targetPlatform, kind ('skill' or 'mcp'), and itemId.",
      };
    }

    try {
      return await platformManager.migrate(body);
    } catch (error) {
      if (isKnownMigrationLookupError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });
}
