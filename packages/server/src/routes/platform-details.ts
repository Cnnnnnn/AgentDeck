import type {
  ConfigEntry,
  ConfigRevealRequest,
  ExtensionKind,
  PlatformDetailSnapshot,
  PlatformManager,
} from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

const VALID_KINDS: ExtensionKind[] = ["skill", "mcp", "plugin"];

function isExtensionKind(value: unknown): value is ExtensionKind {
  return VALID_KINDS.includes(value as ExtensionKind);
}

function isUnknownPlatformError(error: unknown): error is Error {
  return error instanceof Error && error.message.startsWith("Unknown platform:");
}

function sanitizeConfigEntry(entry: ConfigEntry): ConfigEntry {
  return {
    key: entry.key,
    valuePreview: entry.valuePreview,
    valueSource: entry.valueSource,
    isSecret: entry.isSecret,
    secretType: entry.secretType,
    originFile: entry.originFile,
  };
}

function sanitizePlatformSnapshot(snapshot: PlatformDetailSnapshot): PlatformDetailSnapshot {
  return {
    ...snapshot,
    config: snapshot.config.map(sanitizeConfigEntry),
  };
}

function parseRevealRequest(body: unknown): ConfigRevealRequest | null {
  if (!body || typeof body !== "object") {
    return null;
  }

  const candidate = body as Partial<ConfigRevealRequest>;

  if (
    typeof candidate.key !== "string" ||
    candidate.key.length === 0 ||
    typeof candidate.originFile !== "string" ||
    candidate.originFile.length === 0
  ) {
    return null;
  }

  return {
    key: candidate.key,
    originFile: candidate.originFile,
  };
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
      const entries = await platformManager.getConfig(params.id);

      return entries.map(sanitizeConfigEntry);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.get("/platforms/:id/snapshot", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      const snapshot = await platformManager.getPlatformSnapshot(params.id);

      return sanitizePlatformSnapshot(snapshot);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.get("/platforms/:id/health", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await platformManager.getPlatformHealth(params.id);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.post("/platforms/:id/config/reveal", async (request, reply) => {
    const params = request.params as { id: string };
    const revealRequest = parseRevealRequest(request.body);

    if (!revealRequest) {
      reply.code(400);

      return {
        message: "Body must include non-empty 'key' and 'originFile'.",
      };
    }

    try {
      const entries = await platformManager.getConfig(params.id);
      const entry = entries.find(
        (candidate) =>
          candidate.key === revealRequest.key &&
          candidate.originFile === revealRequest.originFile,
      );

      if (!entry) {
        reply.code(404);

        return { message: "Config entry not found." };
      }

      if (!entry.isSecret || !entry.valueRaw) {
        reply.code(400);

        return { message: "Config entry has no protected raw value." };
      }

      reply.header("cache-control", "no-store");

      return {
        key: entry.key,
        originFile: entry.originFile,
        valueRaw: entry.valueRaw,
      };
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.get("/platforms/:id/graph", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await platformManager.getResourceGraph(params.id);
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
