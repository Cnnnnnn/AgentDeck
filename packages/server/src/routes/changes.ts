import {
  canRollbackChange,
  type GovernedMigrationApplyRequest,
  type MigrationRequest,
  type PlatformManager,
} from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

import type { ChangeStore } from "../services/change-store.js";
import {
  buildAcceptanceExecutionWarning,
  GovernedMigrationService,
} from "../services/governed-migration-service.js";
import type { MigrationAcceptanceService } from "../services/migration-acceptance-service.js";

interface RegisterChangeRoutesOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
  acceptanceService?: Pick<MigrationAcceptanceService, "runAcceptance">;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isMigrationRequest(value: unknown): value is MigrationRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const request = value as Partial<MigrationRequest>;

  return (
    isNonEmptyString(request.sourcePlatform) &&
    isNonEmptyString(request.targetPlatform) &&
    (request.kind === "skill" || request.kind === "mcp") &&
    isNonEmptyString(request.itemId)
  );
}

function isGovernedMigrationApplyRequest(
  value: unknown,
): value is GovernedMigrationApplyRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const body = value as Partial<GovernedMigrationApplyRequest>;

  return (
    Array.isArray(body.requests) &&
    body.requests.length > 0 &&
    body.requests.every(isMigrationRequest)
  );
}

function normalizeLimit(value: unknown) {
  if (typeof value !== "string" || value.trim().length === 0) {
    return 20;
  }

  const parsed = Number.parseInt(value, 10);

  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20;
}

function isKnownLookupError(error: unknown) {
  return (
    error instanceof Error &&
    (error.message.startsWith("Unknown platform:") ||
      error.message.startsWith("Unknown skill") ||
      error.message.startsWith("Unknown mcp") ||
      error.message.startsWith("Unknown change:"))
  );
}

export function registerChangeRoutes(
  app: FastifyInstance,
  options: RegisterChangeRoutesOptions,
) {
  const governedMigrationService = new GovernedMigrationService(options);

  app.get("/changes", async (request) => {
    const query = request.query as { limit?: string };

    return options.changeStore.listRecords(normalizeLimit(query.limit));
  });

  app.get("/changes/:id", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await options.changeStore.getRecord(params.id);
    } catch {
      reply.code(404);

      return { message: `Unknown change: ${params.id}` };
    }
  });

  app.get("/changes/:id/acceptance", async (request, reply) => {
    const params = request.params as { id: string };
    const record = await options.changeStore.getRecord(params.id).catch(() => null);

    if (!record) {
      reply.code(404);

      return { message: `Unknown change: ${params.id}` };
    }

    if (!record.acceptance) {
      reply.code(404);

      return { message: `Change ${params.id} has no acceptance report.` };
    }

    return record.acceptance;
  });

  app.post("/changes/migrations/apply", async (request, reply) => {
    if (!isGovernedMigrationApplyRequest(request.body)) {
      reply.code(400);

      return { message: "Request body must include a non-empty requests array." };
    }

    try {
      return await governedMigrationService.applyMigration(request.body);
    } catch (error) {
      if (isKnownLookupError(error)) {
        reply.code(404);

        return { message: error instanceof Error ? error.message : "Unknown resource." };
      }

      if (
        error instanceof Error &&
        error.message.startsWith("Migration has unresolved conflicts:")
      ) {
        reply.code(409);

        return { message: error.message };
      }

      throw error;
    }
  });

  app.post("/changes/:id/rollback", async (request, reply) => {
    const params = request.params as { id: string };
    const record = await options.changeStore.getRecord(params.id).catch(() => null);

    if (!record) {
      reply.code(404);

      return { message: `Unknown change: ${params.id}` };
    }

    if (!canRollbackChange(record)) {
      reply.code(409);

      return { message: `Change ${params.id} cannot be rolled back.` };
    }

    try {
      await options.changeStore.rollbackFiles(record.backupFiles);

      const rolledBackRecord = {
        ...record,
        status: "rolled_back" as const,
        rolledBackAt: new Date().toISOString(),
      };
      await options.changeStore.writeRecord(rolledBackRecord);

      return rolledBackRecord;
    } catch (error) {
      reply.code(500);

      return {
        message: error instanceof Error ? error.message : "Rollback failed.",
      };
    }
  });

  app.post("/changes/:id/acceptance/run", async (request, reply) => {
    const params = request.params as { id: string };
    const record = await options.changeStore.getRecord(params.id).catch(() => null);

    if (!record) {
      reply.code(404);

      return { message: `Unknown change: ${params.id}` };
    }

    if (record.status !== "completed") {
      reply.code(409);

      return { message: `Change ${params.id} is not completed.` };
    }

    if (!options.acceptanceService) {
      reply.code(503);

      return { message: "Acceptance service is not available." };
    }

    const acceptance = await options.acceptanceService.runAcceptance(record)
      .catch((error) => buildAcceptanceExecutionWarning(record, error));
    const latestRecord = await options.changeStore.getRecord(params.id).catch(() => null);

    if (!latestRecord) {
      reply.code(404);

      return { message: `Unknown change: ${params.id}` };
    }

    if (latestRecord.status !== "completed") {
      reply.code(409);

      return { message: `Change ${params.id} is not completed.` };
    }

    await options.changeStore.writeRecord({
      ...latestRecord,
      acceptance,
    });

    return acceptance;
  });
}
