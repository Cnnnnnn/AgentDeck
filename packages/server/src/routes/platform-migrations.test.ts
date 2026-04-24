import Fastify from "fastify";
import { describe, expect, it } from "vitest";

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
} from "@ai-platform-manager/core";
import { PlatformManager } from "@ai-platform-manager/core";

import { registerPlatformMigrationRoutes } from "./platform-migrations.js";

class TestMigrationSourceAdapter implements PlatformAdapter {
  readonly id: string = "cursor";

  async detect(): Promise<Platform> {
    return {
      id: this.id,
      name: "Cursor",
      status: "installed",
      installEvidence: ["test"],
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
        name: "demo-skill",
        source: "filesystem",
        location: "/tmp/source/demo-skill/SKILL.md",
        enabled: true,
      },
    ];
  }

  async getConfig(): Promise<ConfigEntry[]> {
    return [];
  }

  async getResourceStats() {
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

  async buildMigrationPlan(_input: BuildMigrationPlanInput): Promise<MigrationPlan> {
    throw new Error("not used");
  }

  async migrate(_input: BuildMigrationPlanInput): Promise<MigrationResult> {
    throw new Error("not used");
  }
}

class TestMigrationTargetAdapter extends TestMigrationSourceAdapter {
  override readonly id: string = "codex";
  readonly migrationCalls: BuildMigrationPlanInput[] = [];

  override async buildMigrationPlan(input: BuildMigrationPlanInput): Promise<MigrationPlan> {
    this.migrationCalls.push(input);

    return {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: this.id,
      kind: input.item.kind,
      itemId: input.item.id,
      itemName: input.item.name,
      operationType: input.item.kind === "skill" ? "migrate_skill" : "migrate_mcp",
      filesToCreate: ["/tmp/target/demo-skill"],
      filesToModify: [],
      conflicts: [],
      warnings: [],
    };
  }

  override async migrate(input: BuildMigrationPlanInput): Promise<MigrationResult> {
    this.migrationCalls.push(input);

    return {
      success: true,
      summary: "migrated demo-skill",
      changedFiles: ["/tmp/target/demo-skill"],
    };
  }
}

function buildMigrationTestApp() {
  const sourceAdapter = new TestMigrationSourceAdapter();
  const targetAdapter = new TestMigrationTargetAdapter();
  const app = Fastify();
  registerPlatformMigrationRoutes(app, new PlatformManager([sourceAdapter, targetAdapter]));
  return { app, targetAdapter };
}

describe("POST /migrations/plan", () => {
  it("returns a cross-platform migration plan", async () => {
    const { app, targetAdapter } = buildMigrationTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/migrations/plan",
      payload: {
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      operationType: "migrate_skill",
      filesToCreate: ["/tmp/target/demo-skill"],
    });
    expect(targetAdapter.migrationCalls[0]).toMatchObject({
      sourcePlatform: "cursor",
      item: expect.objectContaining({ id: "demo-skill" }),
    });
  });

  it("returns 400 when the request body is invalid", async () => {
    const { app } = buildMigrationTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/migrations/plan",
      payload: {
        sourcePlatform: "cursor",
      },
    });

    expect(response.statusCode).toBe(400);
  });
});

describe("POST /migrations/apply", () => {
  it("applies a cross-platform migration request", async () => {
    const { app } = buildMigrationTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/migrations/apply",
      payload: {
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      summary: "migrated demo-skill",
      changedFiles: ["/tmp/target/demo-skill"],
    });
  });
});
