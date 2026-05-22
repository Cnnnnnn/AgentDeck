import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  AcceptanceReport,
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  BuildMigrationPlanInput,
  ChangeRecord,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformAdapter,
  PlatformResourceStats,
} from "@ai-platform-manager/core";
import { buildAcceptanceReport, PlatformManager } from "@ai-platform-manager/core";

import { ChangeStore } from "./change-store.js";
import { GovernedMigrationService } from "./governed-migration-service.js";

class SourceAdapter implements PlatformAdapter {
  readonly id: string = "cursor";

  async detect(): Promise<Platform> {
    return {
      id: this.id,
      name: "Cursor",
      status: "installed",
      installEvidence: [],
      configLocations: [],
      supportedCapabilities: ["skills", "mcps", "config", "apply"],
    };
  }

  getOverview(): Promise<Platform> {
    return this.detect();
  }

  async listItems(kind: ExtensionKind): Promise<ExtensionItem[]> {
    if (kind !== "skill") {
      return [];
    }

    return [
      {
        id: "demo-skill",
        kind: "skill",
        name: "Demo Skill",
        source: "filesystem",
        location: "/tmp/source/demo-skill/SKILL.md",
        enabled: true,
      },
    ];
  }

  async getConfig(): Promise<ConfigEntry[]> {
    return [];
  }

  async getResourceStats(): Promise<PlatformResourceStats> {
    return {
      skills: { enabled: 1, discoverable: 1 },
      mcps: { enabled: 0, discoverable: 0 },
      plugins: { enabled: 0, discoverable: 0 },
    };
  }

  async buildApplyPlan(_input: BuildApplyPlanInput): Promise<ApplyPlan> {
    throw new Error("not used");
  }

  async apply(_plan: ApplyPlan): Promise<ApplyResult> {
    throw new Error("not used");
  }

  async buildMigrationPlan(
    _input: BuildMigrationPlanInput,
  ): Promise<MigrationPlan> {
    throw new Error("not used");
  }

  async migrate(_input: BuildMigrationPlanInput): Promise<MigrationResult> {
    throw new Error("not used");
  }
}

class TargetAdapter extends SourceAdapter {
  override readonly id = "codex";
  readonly configPath: string;
  readonly createdSkillPath: string;
  readonly shouldFail: boolean;
  readonly migrationCalls: BuildMigrationPlanInput[] = [];

  constructor(configPath: string, createdSkillPath: string, shouldFail = false) {
    super();
    this.configPath = configPath;
    this.createdSkillPath = createdSkillPath;
    this.shouldFail = shouldFail;
  }

  override async buildMigrationPlan(
    input: BuildMigrationPlanInput,
  ): Promise<MigrationPlan> {
    return {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: this.id,
      kind: input.item.kind,
      itemId: input.item.id,
      itemName: input.item.name,
      operationType: "migrate_skill",
      filesToCreate: [this.createdSkillPath],
      filesToModify: [this.configPath],
      conflicts: [],
      warnings: [],
    };
  }

  override async migrate(
    input: BuildMigrationPlanInput,
  ): Promise<MigrationResult> {
    this.migrationCalls.push(input);
    if (this.shouldFail) {
      throw new Error("target write failed");
    }

    await writeFile(this.configPath, "{\"after\":true}", "utf8");
    await mkdir(dirname(this.createdSkillPath), { recursive: true });
    await writeFile(this.createdSkillPath, "# Demo Skill\n", "utf8");

    return {
      success: true,
      summary: "migrated Demo Skill",
      changedFiles: [this.configPath, this.createdSkillPath],
    };
  }
}

let rootDir: string;
let configPath: string;
let createdSkillPath: string;

interface TestAcceptanceService {
  runAcceptance(record: ChangeRecord): Promise<AcceptanceReport>;
}

function createPassingAcceptanceReport(evidencePath: string) {
  return buildAcceptanceReport(
    [
      {
        id: "target-resource:demo-skill",
        kind: "target_resource_detected",
        status: "passed",
        title: "Target skill detected",
        description: "Demo Skill is discoverable in the target platform.",
        evidence: [evidencePath],
        remediation: [
          {
            type: "open_target_resource",
            label: "Open Demo Skill",
            resourceId: "demo-skill",
          },
        ],
      },
    ],
    new Date("2026-01-01T00:00:00.000Z"),
  );
}

function createService(
  target: TargetAdapter,
  store = new ChangeStore({ rootDir }),
  acceptanceService?: TestAcceptanceService,
) {
  return {
    service: new GovernedMigrationService({
      platformManager: new PlatformManager([new SourceAdapter(), target]),
      changeStore: store,
      acceptanceService,
    }),
    store,
  };
}

describe("GovernedMigrationService", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "agentdeck-governed-migration-"));
    configPath = join(rootDir, "codex-settings.json");
    createdSkillPath = join(rootDir, "skills", "demo-skill", "SKILL.md");
    await writeFile(configPath, "{\"before\":true}", "utf8");
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("creates backups and completed change records around migrations", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    const store = new ChangeStore({ rootDir });
    const writeRecord = vi.spyOn(store, "writeRecord");
    const { service } = createService(target, store);

    const result = await service.applyMigration({
      requests: [
        {
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        },
      ],
    });

    expect(result.results).toEqual([
      {
        success: true,
        summary: "migrated Demo Skill",
        changedFiles: [configPath, createdSkillPath],
      },
    ]);
    expect(result.change).toMatchObject({
      type: "migration",
      status: "completed",
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      plannedFiles: {
        create: [createdSkillPath],
        modify: [configPath],
      },
      changedFiles: [configPath, createdSkillPath],
      resources: [{ kind: "skill", id: "demo-skill", name: "Demo Skill" }],
    });
    expect(result.change.completedAt).toEqual(expect.any(String));
    expect(writeRecord.mock.calls.map(([record]) => record.status)).toEqual([
      "pending",
      "completed",
    ]);

    const configBackup = result.change.backupFiles.find(
      (backup) => backup.originalPath === configPath,
    );
    expect(configBackup).toMatchObject({
      originalPath: configPath,
      existedBefore: true,
      sha256Before: expect.stringMatching(/^[a-f0-9]{64}$/),
      sha256After: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
    await expect(readFile(configBackup?.backupPath ?? "", "utf8")).resolves.toBe(
      "{\"before\":true}",
    );

    expect(
      result.change.backupFiles.find(
        (backup) => backup.originalPath === createdSkillPath,
      ),
    ).toMatchObject({
      originalPath: createdSkillPath,
      existedBefore: false,
      sha256After: expect.stringMatching(/^[a-f0-9]{64}$/),
    });
  });

  it("attaches injected acceptance reports to completed migration records", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    const store = new ChangeStore({ rootDir });
    const writeRecord = vi.spyOn(store, "writeRecord");
    const acceptance = createPassingAcceptanceReport(createdSkillPath);
    const acceptanceService: TestAcceptanceService = {
      runAcceptance: vi.fn(async (record) => {
        expect(record).toMatchObject({
          status: "completed",
          changedFiles: [configPath, createdSkillPath],
        });
        expect(record.acceptance).toBeUndefined();

        return acceptance;
      }),
    };
    const { service } = createService(target, store, acceptanceService);

    const result = await service.applyMigration({
      requests: [
        {
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        },
      ],
    });

    expect(acceptanceService.runAcceptance).toHaveBeenCalledTimes(1);
    expect(writeRecord.mock.calls.map(([record]) => record.status)).toEqual([
      "pending",
      "completed",
      "completed",
    ]);
    expect(writeRecord.mock.calls[1]?.[0].acceptance).toBeUndefined();
    expect(writeRecord.mock.calls[2]?.[0].acceptance).toEqual(acceptance);
    expect(result.change.acceptance?.status).toBe("passed");
    expect(result.change.acceptance).toEqual(acceptance);

    const persistedRecord = await store.getRecord(result.change.id);
    expect(persistedRecord.acceptance?.status).toBe("passed");
    expect(persistedRecord.acceptance).toEqual(acceptance);
  });

  it("keeps completed migrations successful when acceptance execution fails", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    const store = new ChangeStore({ rootDir });
    const acceptanceService: TestAcceptanceService = {
      runAcceptance: vi.fn(async () => {
        throw new Error("acceptance scanner unavailable");
      }),
    };
    const { service } = createService(target, store, acceptanceService);

    const result = await service.applyMigration({
      requests: [
        {
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        },
      ],
    });

    expect(result.change.status).toBe("completed");
    expect(result.change.acceptance?.status).toBe("warning");
    expect(result.change.acceptance?.checks).toEqual([
      expect.objectContaining({
        id: `acceptance-execution:${result.change.id}`,
        kind: "target_resource_detected",
        status: "warning",
        title: "验收执行未完成",
        description: "迁移写入已完成，但验收扫描执行失败。",
        evidence: [expect.stringContaining("acceptance scanner unavailable")],
        remediation: [{ type: "rerun_acceptance", label: "重新验收" }],
      }),
    ]);

    const persistedRecord = await store.getRecord(result.change.id);
    expect(persistedRecord.status).toBe("completed");
    expect(persistedRecord.acceptance).toEqual(result.change.acceptance);
  });

  it("records failed changes without hiding the error", async () => {
    const acceptanceService: TestAcceptanceService = {
      runAcceptance: vi.fn(async () =>
        createPassingAcceptanceReport(createdSkillPath),
      ),
    };
    const { service } = createService(
      new TargetAdapter(configPath, createdSkillPath, true),
      new ChangeStore({ rootDir }),
      acceptanceService,
    );

    await expect(
      service.applyMigration({
        requests: [
          {
            sourcePlatform: "cursor",
            targetPlatform: "codex",
            kind: "skill",
            itemId: "demo-skill",
          },
        ],
      }),
    ).rejects.toThrow("target write failed");

    expect(acceptanceService.runAcceptance).not.toHaveBeenCalled();

    const records = await new ChangeStore({ rootDir }).listRecords(10);
    expect(records[0]).toMatchObject({
      status: "failed",
      error: "target write failed",
    });
    expect(records[0]?.failedAt).toEqual(expect.any(String));
    expect(records[0]?.acceptance).toBeUndefined();
  });

  it("records false migration results as failed changes", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    vi.spyOn(target, "migrate").mockResolvedValueOnce({
      success: false,
      summary: "blocked",
      changedFiles: [configPath],
    });
    const acceptanceService: TestAcceptanceService = {
      runAcceptance: vi.fn(async () =>
        createPassingAcceptanceReport(createdSkillPath),
      ),
    };
    const { service } = createService(
      target,
      new ChangeStore({ rootDir }),
      acceptanceService,
    );

    await expect(
      service.applyMigration({
        requests: [
          {
            sourcePlatform: "cursor",
            targetPlatform: "codex",
            kind: "skill",
            itemId: "demo-skill",
          },
        ],
      }),
    ).rejects.toThrow("blocked");

    expect(acceptanceService.runAcceptance).not.toHaveBeenCalled();

    const records = await new ChangeStore({ rootDir }).listRecords(10);
    expect(records[0]).toMatchObject({
      status: "failed",
      changedFiles: [configPath],
      error: "blocked",
    });
    expect(records[0]?.acceptance).toBeUndefined();
  });

  it("rejects migration plans with conflicts before writing or migrating", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    vi.spyOn(target, "buildMigrationPlan").mockResolvedValueOnce({
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      kind: "skill",
      itemId: "demo-skill",
      itemName: "Demo Skill",
      operationType: "migrate_skill",
      filesToCreate: [createdSkillPath],
      filesToModify: [configPath],
      conflicts: ["target already exists"],
      warnings: [],
    });
    const { service } = createService(target);

    await expect(
      service.applyMigration({
        requests: [
          {
            sourcePlatform: "cursor",
            targetPlatform: "codex",
            kind: "skill",
            itemId: "demo-skill",
          },
        ],
      }),
    ).rejects.toThrow(
      "Migration has unresolved conflicts: target already exists",
    );
    expect(target.migrationCalls).toEqual([]);
    await expect(new ChangeStore({ rootDir }).listRecords(10)).resolves.toEqual(
      [],
    );
  });

  it("rejects empty and mixed-route migration batches before planning", async () => {
    const target = new TargetAdapter(configPath, createdSkillPath);
    const buildMigrationPlan = vi.spyOn(target, "buildMigrationPlan");
    const { service } = createService(target);

    await expect(
      service.applyMigration({ requests: [] }),
    ).rejects.toThrow("At least one migration request is required.");
    await expect(
      service.applyMigration({
        requests: [
          {
            sourcePlatform: "cursor",
            targetPlatform: "codex",
            kind: "skill",
            itemId: "demo-skill",
          },
          {
            sourcePlatform: "workbuddy",
            targetPlatform: "codex",
            kind: "skill",
            itemId: "demo-skill",
          },
        ],
      }),
    ).rejects.toThrow(
      "A governed migration change must use one source platform and one target platform.",
    );
    expect(buildMigrationPlan).not.toHaveBeenCalled();
  });
});
