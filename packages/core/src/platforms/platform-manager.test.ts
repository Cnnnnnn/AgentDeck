import { describe, expect, it, vi } from "vitest";

import type { PlatformAdapter } from "../contracts/platform-adapter.js";
import { PlatformManager } from "./platform-manager.js";

describe("PlatformManager", () => {
  it("aggregates platform overviews from adapters", async () => {
    const adapter: PlatformAdapter = {
      id: "cursor",
      detect: vi.fn().mockResolvedValue({
        id: "cursor",
        name: "Cursor",
        status: "installed",
        installEvidence: ["/Applications/Cursor.app"],
        configLocations: [],
        supportedCapabilities: ["skills", "mcps", "config"],
      }),
      getOverview: vi.fn(),
      listItems: vi.fn(),
      getConfig: vi.fn(),
      getResourceStats: vi.fn().mockResolvedValue({
        skills: { enabled: 0, discoverable: 0 },
        mcps: { enabled: 0, discoverable: 0 },
        plugins: { enabled: 0, discoverable: 0 },
      }),
      buildApplyPlan: vi.fn(),
      apply: vi.fn(),
      buildMigrationPlan: vi.fn(),
      migrate: vi.fn(),
    };

    const manager = new PlatformManager([adapter]);

    await expect(manager.listPlatforms()).resolves.toHaveLength(1);
  });

  it("builds a migration plan by resolving the source item and target adapter", async () => {
    const sourceAdapter: PlatformAdapter = {
      id: "cursor",
      detect: vi.fn(),
      getOverview: vi.fn(),
      listItems: vi.fn().mockResolvedValue([
        {
          id: "demo-skill",
          kind: "skill",
          name: "demo-skill",
          source: "filesystem",
          location: "/tmp/demo-skill/SKILL.md",
          enabled: true,
        },
      ]),
      getConfig: vi.fn(),
      getResourceStats: vi.fn(),
      buildApplyPlan: vi.fn(),
      apply: vi.fn(),
      buildMigrationPlan: vi.fn(),
      migrate: vi.fn(),
    };
    const targetAdapter: PlatformAdapter = {
      ...sourceAdapter,
      id: "codex",
      listItems: vi.fn(),
      buildMigrationPlan: vi.fn().mockResolvedValue({
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
        itemName: "demo-skill",
        operationType: "migrate_skill",
        filesToCreate: ["/tmp/target/demo-skill"],
        filesToModify: [],
        conflicts: [],
        warnings: [],
      }),
    };

    const manager = new PlatformManager([sourceAdapter, targetAdapter]);

    await expect(
      manager.buildMigrationPlan({
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
      }),
    ).resolves.toMatchObject({
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      operationType: "migrate_skill",
    });
    expect(targetAdapter.buildMigrationPlan).toHaveBeenCalledWith({
      sourcePlatform: "cursor",
      item: expect.objectContaining({
        id: "demo-skill",
      }),
    });
  });
});
