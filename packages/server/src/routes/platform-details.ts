import type { ExtensionKind, PlatformManager } from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

const VALID_KINDS: ExtensionKind[] = ["skill", "mcp", "plugin"];

function isExtensionKind(value: unknown): value is ExtensionKind {
  return VALID_KINDS.includes(value as ExtensionKind);
}

function isUnknownPlatformError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("Unknown platform:");
}

export function registerPlatformDetailsRoutes(
  app: FastifyInstance,
  platformManager: PlatformManager,
) {
  app.get("/platforms/:id/items", async (request, reply) => {
    const params = request.params as { id: string };
    const query = request.query as { kind?: string };

    if (!isExtensionKind(query.kind)) {
      reply.code(400);

      return {
        message: "Query parameter 'kind' must be 'skill', 'mcp', or 'plugin'.",
      };
    }

    try {
      return await platformManager.listItems(params.id, query.kind);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.get("/platforms/:id/config", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await platformManager.getConfig(params.id);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.get("/platforms/:id/stats", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await platformManager.getResourceStats(params.id);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);
        return { message: error.message };
      }

      throw error;
    }
  });
}
