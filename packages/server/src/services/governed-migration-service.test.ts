import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  BuildMigrationPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformAdapter,
  PlatformResourceStats,
} from "@ai-platform-manager/core";
import { PlatformManager } from "@ai-platform-manager/core";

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

function createService(target: TargetAdapter, store = new ChangeStore({ rootDir })) {
  return {
    service: new GovernedMigrationService({
      platformManager: new PlatformManager([new SourceAdapter(), target]),
      changeStore: store,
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

  it("records failed changes without hiding the error", async () => {
    const { service } = createService(
      new TargetAdapter(configPath, createdSkillPath, true),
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

    const records = await new ChangeStore({ rootDir }).listRecords(10);
    expect(records[0]).toMatchObject({
      status: "failed",
      error: "target write failed",
    });
    expect(records[0]?.failedAt).toEqual(expect.any(String));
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
