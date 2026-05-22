import type {
  ChangeRecord,
  ChangeResource,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  PlatformManager,
} from "@ai-platform-manager/core";

import type { ChangeStore } from "./change-store.js";

interface GovernedMigrationServiceOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
}

interface PreparedMigration {
  request: MigrationRequest;
  plan: MigrationPlan;
}

function unique(values: string[]) {
  return [...new Set(values)];
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Migration failed.";
}

function assertSingleRouteContext(requests: MigrationRequest[]) {
  if (requests.length === 0) {
    throw new Error("At least one migration request is required.");
  }

  const sourcePlatforms = new Set(
    requests.map((request) => request.sourcePlatform),
  );
  const targetPlatforms = new Set(
    requests.map((request) => request.targetPlatform),
  );

  if (sourcePlatforms.size !== 1 || targetPlatforms.size !== 1) {
    throw new Error(
      "A governed migration change must use one source platform and one target platform.",
    );
  }
}

function toChangeResource(plan: MigrationPlan): ChangeResource {
  return {
    kind: plan.kind === "mcp" ? "mcp" : "skill",
    id: plan.itemId,
    name: plan.itemName,
  };
}

export class GovernedMigrationService {
  private readonly platformManager: PlatformManager;
  private readonly changeStore: ChangeStore;

  constructor(options: GovernedMigrationServiceOptions) {
    this.platformManager = options.platformManager;
    this.changeStore = options.changeStore;
  }

  async applyMigration(
    input: GovernedMigrationApplyRequest,
  ): Promise<GovernedMigrationApplyResult> {
    const { requests } = input;
    assertSingleRouteContext(requests);

    const prepared = await this.prepareMigrations(requests);
    const conflicts = prepared.flatMap(({ plan }) => plan.conflicts);
    if (conflicts.length > 0) {
      throw new Error(
        `Migration has unresolved conflicts: ${conflicts.join("; ")}`,
      );
    }

    const changeId = this.changeStore.createChangeId();
    const plans = prepared.map(({ plan }) => plan);
    const plannedFiles = {
      create: unique(plans.flatMap((plan) => plan.filesToCreate)),
      modify: unique(plans.flatMap((plan) => plan.filesToModify)),
    };
    const backupFiles = await this.changeStore.backupFiles(changeId, [
      ...plannedFiles.modify,
      ...plannedFiles.create,
    ]);
    const baseRecord: ChangeRecord = {
      id: changeId,
      type: "migration",
      status: "pending",
      createdAt: new Date().toISOString(),
      sourcePlatform: requests[0].sourcePlatform,
      targetPlatform: requests[0].targetPlatform,
      resources: plans.map(toChangeResource),
      plannedFiles,
      changedFiles: [],
      backupFiles,
    };

    await this.changeStore.writeRecord(baseRecord);

    const results: MigrationResult[] = [];
    try {
      for (const { request } of prepared) {
        results.push(await this.platformManager.migrate(request));
      }

      const completedRecord: ChangeRecord = {
        ...baseRecord,
        status: "completed",
        completedAt: new Date().toISOString(),
        changedFiles: unique(results.flatMap((result) => result.changedFiles)),
        backupFiles: await this.changeStore.markHashesAfter(
          baseRecord.backupFiles,
        ),
      };
      await this.changeStore.writeRecord(completedRecord);

      return {
        change: completedRecord,
        results,
      };
    } catch (error) {
      const failedRecord: ChangeRecord = {
        ...baseRecord,
        status: "failed",
        failedAt: new Date().toISOString(),
        changedFiles: unique(results.flatMap((result) => result.changedFiles)),
        error: getErrorMessage(error),
      };
      await this.changeStore.writeRecord(failedRecord);
      throw error;
    }
  }

  private async prepareMigrations(
    requests: MigrationRequest[],
  ): Promise<PreparedMigration[]> {
    const prepared: PreparedMigration[] = [];

    for (const request of requests) {
      prepared.push({
        request,
        plan: await this.platformManager.buildMigrationPlan(request),
      });
    }

    return prepared;
  }
}
