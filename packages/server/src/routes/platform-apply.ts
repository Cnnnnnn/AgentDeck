import type { BuildApplyPlanInput, ExtensionKind, PlatformManager } from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

const VALID_KINDS: ExtensionKind[] = ["skill", "mcp"];

function isExtensionKind(value: unknown): value is ExtensionKind {
  return VALID_KINDS.includes(value as ExtensionKind);
}

function isUnknownPlatformError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("Unknown platform:");
}

function isBuildApplyPlanInput(value: unknown): value is BuildApplyPlanInput {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const body = value as Partial<BuildApplyPlanInput>;
  return typeof body.itemName === "string" && body.itemName.length > 0 && isExtensionKind(body.kind);
}

export function registerPlatformApplyRoutes(
  app: FastifyInstance,
  platformManager: PlatformManager,
) {
  app.post("/platforms/:id/apply-plan", async (request, reply) => {
    const params = request.params as { id: string };
    const body = request.body;

    if (!isBuildApplyPlanInput(body)) {
      reply.code(400);

      return {
        message: "Request body must include non-empty 'itemName' and 'kind' ('skill' or 'mcp').",
      };
    }

    try {
      return await platformManager.getAdapter(params.id).buildApplyPlan(body);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.post("/platforms/:id/apply", async (request, reply) => {
    const params = request.params as { id: string };
    const body = request.body;

    if (!isBuildApplyPlanInput(body)) {
      reply.code(400);

      return {
        message: "Request body must include non-empty 'itemName' and 'kind' ('skill' or 'mcp').",
      };
    }

    try {
      const adapter = platformManager.getAdapter(params.id);
      const plan = await adapter.buildApplyPlan(body);
      return await adapter.apply(plan);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });
}
