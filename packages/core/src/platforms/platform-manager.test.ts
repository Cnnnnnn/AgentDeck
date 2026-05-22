import { describe, expect, it, vi } from "vitest";

import type { PlatformAdapter } from "../contracts/platform-adapter.js";
import type {
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  Platform,
  PlatformResourceStats,
} from "../types.js";
import { PlatformManager } from "./platform-manager.js";

const DETECTED_PLATFORM: Platform = {
  id: "cursor",
  name: "Cursor",
  status: "installed",
  installEvidence: ["/Applications/Cursor.app"],
  configLocations: ["/tmp/cursor/settings.json"],
  supportedCapabilities: ["skills", "mcps", "plugins", "config"],
};

const BASE_STATS: PlatformResourceStats = {
  skills: { enabled: 1, discoverable: 1 },
  mcps: { enabled: 1, discoverable: 1 },
  plugins: { enabled: 1, discoverable: 1 },
};

function createResourceAdapter(
  overrides: Partial<PlatformAdapter> = {},
): PlatformAdapter {
  const itemsByKind: Record<ExtensionKind, ExtensionItem[]> = {
    skill: [
      {
        id: "amap-search",
        kind: "skill",
        name: "amap-search",
        source: "filesystem",
        location: "/tmp/cursor/skills/amap-search/SKILL.md",
        enabled: true,
        ownerMcp: "amap",
        rawConfigRef: "AMAP_MAPS_API_KEY",
        configRequirements: [
          {
            key: "AMAP_MAPS_API_KEY",
            category: "manual_required",
          },
        ],
      },
    ],
    mcp: [
      {
        id: "amap",
        kind: "mcp",
        name: "amap",
        source: "settings",
        location: "/tmp/cursor/mcp.json",
        enabled: true,
        rawConfigRef: "AMAP_MAPS_API_KEY",
      },
    ],
    plugin: [
      {
        id: "maps-plugin",
        kind: "plugin",
        name: "maps-plugin",
        source: "plugin",
        location: "/tmp/cursor/plugins/maps-plugin/plugin.json",
        enabled: true,
        pluginKey: "maps-plugin",
      },
    ],
  };
  const config: ConfigEntry[] = [
    {
      key: "AMAP_MAPS_API_KEY",
      valuePreview: "sk-****1234",
      valueRaw: "sk-real-secret-1234",
      valueSource: "env",
      isSecret: true,
      secretType: "api_key",
      originFile: "/tmp/cursor/.env",
    },
  ];

  return {
    id: DETECTED_PLATFORM.id,
    detect: vi.fn().mockResolvedValue(DETECTED_PLATFORM),
    getOverview: vi.fn().mockResolvedValue(DETECTED_PLATFORM),
    listItems: vi.fn(async (kind: ExtensionKind) => itemsByKind[kind]),
    getConfig: vi.fn().mockResolvedValue(config),
    getResourceStats: vi.fn().mockResolvedValue(BASE_STATS),
    buildApplyPlan: vi.fn(),
    apply: vi.fn(),
    buildMigrationPlan: vi.fn(),
    migrate: vi.fn(),
    ...overrides,
  };
}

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

  it("builds a resource graph from adapter inventory without exposing raw secrets", async () => {
    const adapter = createResourceAdapter();
    const manager = new PlatformManager([adapter]);

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-24T09:10:11.000Z"));

    try {
      const graph = await manager.getResourceGraph("cursor");

      expect(adapter.detect).toHaveBeenCalledTimes(1);
      expect(adapter.listItems).toHaveBeenCalledTimes(3);
      expect(adapter.listItems).toHaveBeenCalledWith("skill");
      expect(adapter.listItems).toHaveBeenCalledWith("mcp");
      expect(adapter.listItems).toHaveBeenCalledWith("plugin");
      expect(adapter.getConfig).toHaveBeenCalledTimes(1);

      expect(graph).toMatchObject({
        platformId: "cursor",
        generatedAt: "2026-04-24T09:10:11.000Z",
      });
      expect(graph.nodes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: "platform:cursor", kind: "platform" }),
          expect.objectContaining({ id: "skill:cursor:amap-search", kind: "skill" }),
          expect.objectContaining({ id: "mcp:cursor:amap", kind: "mcp" }),
          expect.objectContaining({
            id: expect.stringContaining("secret:cursor:"),
            kind: "secret",
            name: "AMAP_MAPS_API_KEY",
          }),
        ]),
      );
      expect(graph.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            from: "mcp:cursor:amap",
            to: "skill:cursor:amap-search",
            type: "owns",
            reason: "explicit_owner_mcp",
          }),
          expect.objectContaining({
            from: "skill:cursor:amap-search",
            type: "requires_config",
            reason: "config_requirement",
          }),
        ]),
      );
      expect(JSON.stringify(graph)).not.toContain("sk-real-secret-1234");
    } finally {
      vi.useRealTimers();
    }
  });

  it("preserves the unknown platform error semantics for resource graph lookups", async () => {
    const manager = new PlatformManager([createResourceAdapter()]);

    await expect(manager.getResourceGraph("codex")).rejects.toThrow(
      "Unknown platform: codex",
    );
  });

  it("builds a platform snapshot with inventory, config, and stats in one manager call", async () => {
    const adapter = createResourceAdapter();
    const manager = new PlatformManager([adapter]);

    const snapshot = await manager.getPlatformSnapshot("cursor");

    expect(adapter.detect).toHaveBeenCalledTimes(1);
    expect(adapter.listItems).toHaveBeenCalledWith("skill");
    expect(adapter.listItems).toHaveBeenCalledWith("mcp");
    expect(adapter.listItems).toHaveBeenCalledWith("plugin");
    expect(adapter.getConfig).toHaveBeenCalledTimes(1);
    expect(adapter.getResourceStats).toHaveBeenCalledTimes(1);
    expect(snapshot).toMatchObject({
      platform: DETECTED_PLATFORM,
      skills: [expect.objectContaining({ id: "amap-search" })],
      mcps: [expect.objectContaining({ id: "amap" })],
      plugins: [expect.objectContaining({ id: "maps-plugin" })],
      stats: BASE_STATS,
      generatedAt: expect.any(String),
    });
  });

  it("builds platform health from snapshot and graph without exposing raw secrets", async () => {
    const adapter = createResourceAdapter();
    const manager = new PlatformManager([adapter]);
    const snapshotSpy = vi.spyOn(manager, "getPlatformSnapshot");
    const graphSpy = vi.spyOn(manager, "getResourceGraph");

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-04-24T09:10:11.000Z"));

    try {
      const report = await manager.getPlatformHealth("cursor");

      expect(snapshotSpy).toHaveBeenCalledWith("cursor");
      expect(graphSpy).toHaveBeenCalledWith("cursor");
      expect(report).toMatchObject({
        platformId: "cursor",
        generatedAt: "2026-04-24T09:10:11.000Z",
        summary: expect.objectContaining({
          blockerCount: 0,
          warningCount: 0,
          healthyCount: 1,
        }),
      });
      expect(report.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            severity: "healthy",
            category: "healthy_dependency",
            resourceRefs: expect.arrayContaining([
              expect.objectContaining({
                id: "skill:amap-search",
                kind: "skill",
                name: "amap-search",
              }),
            ]),
          }),
        ]),
      );

      const serialized = JSON.stringify(report);
      expect(serialized).not.toContain("sk-real-secret-1234");
      expect(serialized).not.toContain("valueRaw");
    } finally {
      vi.useRealTimers();
    }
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
