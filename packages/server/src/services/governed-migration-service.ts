import type {
  AcceptanceReport,
  ChangeRecord,
  ChangeResource,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  PlatformManager,
} from "@ai-platform-manager/core";
import { buildAcceptanceReport } from "@ai-platform-manager/core";

import type { ChangeStore } from "./change-store.js";

interface MigrationAcceptanceRunner {
  runAcceptance(record: ChangeRecord): Promise<AcceptanceReport>;
}

interface GovernedMigrationServiceOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
  acceptanceService?: MigrationAcceptanceRunner;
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

function getFailedMigrationResultMessage(result: MigrationResult) {
  const summary = result.summary.trim();
  return summary.length > 0 ? summary : "Migration failed.";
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
  private readonly acceptanceService?: MigrationAcceptanceRunner;

  constructor(options: GovernedMigrationServiceOptions) {
    this.platformManager = options.platformManager;
    this.changeStore = options.changeStore;
    this.acceptanceService = options.acceptanceService;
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
    let completedRecordBeforeAcceptance: ChangeRecord;
    try {
      for (const { request } of prepared) {
        const result = await this.platformManager.migrate(request);
        results.push(result);

        if (!result.success) {
          throw new Error(getFailedMigrationResultMessage(result));
        }
      }

      completedRecordBeforeAcceptance = {
        ...baseRecord,
        status: "completed",
        completedAt: new Date().toISOString(),
        changedFiles: unique(results.flatMap((result) => result.changedFiles)),
        backupFiles: await this.changeStore.markHashesAfter(
          baseRecord.backupFiles,
        ),
      };
      await this.changeStore.writeRecord(completedRecordBeforeAcceptance);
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

    const completedRecord = await this.attachAcceptance(
      completedRecordBeforeAcceptance,
    );
    if (completedRecord !== completedRecordBeforeAcceptance) {
      await this.changeStore.writeRecord(completedRecord);
    }

    return {
      change: completedRecord,
      results,
    };
  }

  private async attachAcceptance(record: ChangeRecord): Promise<ChangeRecord> {
    if (!this.acceptanceService) {
      return record;
    }

    try {
      return {
        ...record,
        acceptance: await this.acceptanceService.runAcceptance(record),
      };
    } catch (error) {
      return {
        ...record,
        acceptance: buildAcceptanceExecutionWarning(record, error),
      };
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

export function buildAcceptanceExecutionWarning(
  record: ChangeRecord,
  error: unknown,
): AcceptanceReport {
  return buildAcceptanceReport([
    {
      id: `acceptance-execution:${record.id}`,
      kind: "target_resource_detected",
      status: "warning",
      title: "验收执行未完成",
      description: "迁移写入已完成，但验收扫描执行失败。",
      evidence: [getAcceptanceExecutionErrorMessage(error)],
      remediation: [{ type: "rerun_acceptance", label: "重新验收" }],
    },
  ]);
}

function getAcceptanceExecutionErrorMessage(error: unknown) {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }

  return "Unknown acceptance execution error.";
}
