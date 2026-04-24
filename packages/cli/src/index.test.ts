import { describe, expect, it, vi } from "vitest";

import type {
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformResourceStats,
  ResourceGraph,
} from "@ai-platform-manager/core";

import { runCli } from "./index.js";

const GRAPH_FIXTURE = {
  platformId: "cursor",
  generatedAt: "2026-04-24T10:00:00.000Z",
  nodes: [
    {
      id: "platform:cursor",
      kind: "platform",
      name: "Cursor",
      platformId: "cursor",
      source: "inventory",
      status: "installed",
    },
    {
      id: "global_scope:cursor:shared",
      kind: "global_scope",
      name: "shared",
      platformId: "cursor",
      source: "inventory",
      metadata: {
        valueRaw: "global-raw-should-not-leak",
      } as never,
    },
    {
      id: "plugin:cursor:maps-plugin",
      kind: "plugin",
      name: "maps-plugin",
      platformId: "cursor",
      source: "plugin",
      enabled: true,
      location: "/tmp/cursor/plugins/maps-plugin/plugin.json",
    },
    {
      id: "mcp:cursor:amap",
      kind: "mcp",
      name: "amap",
      platformId: "cursor",
      source: "settings",
      enabled: true,
      location: "/tmp/cursor/mcp.json",
    },
    {
      id: "skill:cursor:amap-search",
      kind: "skill",
      name: "amap-search",
      platformId: "cursor",
      source: "filesystem",
      enabled: true,
      location: "/tmp/cursor/skills/amap-search/SKILL.md",
    },
    {
      id: "config:cursor:%2Ftmp%2Fcursor%2Fplugin.json%3AAMAP_ENDPOINT",
      kind: "config",
      name: "AMAP_ENDPOINT",
      platformId: "cursor",
      source: "plugin.json",
      location: "/tmp/cursor/plugin.json",
      metadata: {
        valuePreview: "https://maps.example",
        valueSource: "plugin.json",
        originFile: "/tmp/cursor/plugin.json",
        isSecret: false,
      },
    },
    {
      id: "secret:cursor:%2Ftmp%2Fcursor%2F.env%3AAMAP_MAPS_API_KEY",
      kind: "secret",
      name: "AMAP_MAPS_API_KEY",
      platformId: "cursor",
      source: "env",
      location: "/tmp/cursor/.env",
      metadata: {
        valuePreview: "sk-****1234",
        valueRaw: "secret-raw-should-not-leak",
        valueSource: "env",
        originFile: "/tmp/cursor/.env",
        isSecret: true,
        secretType: "api_key",
        nested: {
          valueRaw: "nested-raw-should-not-leak",
          keep: "yes",
        },
      },
    },
  ],
  edges: [
    {
      id: "contains:platform:cursor:skill:cursor:amap-search",
      from: "platform:cursor",
      to: "skill:cursor:amap-search",
      type: "contains",
      confidence: 1,
      reason: "platform_inventory",
      evidence: ["/tmp/cursor/skills/amap-search/SKILL.md"],
    },
  ],
  warnings: [
    {
      code: "secret_raw_value_removed",
      message: "Raw secret values were omitted from graph output.",
      nodeIds: ["secret:cursor:%2Ftmp%2Fcursor%2F.env%3AAMAP_MAPS_API_KEY"],
    },
  ],
  stats: {
    platformCount: 1,
    pluginCount: 1,
    mcpCount: 1,
    skillCount: 1,
    configCount: 1,
    secretCount: 1,
    totalNodeCount: 7,
    totalEdgeCount: 1,
    totalWarningCount: 1,
    duplicateNodeCount: 0,
    duplicateEdgeCount: 0,
    duplicateGroupCount: 0,
    unresolvedSkillCount: 0,
    lowConfidenceEdgeCount: 0,
  },
};

const SANITIZED_GRAPH_FIXTURE = JSON.parse(
  JSON.stringify(GRAPH_FIXTURE, (key, value) => (key === "valueRaw" ? undefined : value)),
) as ResourceGraph;

type TestManager = {
  listPlatforms: ReturnType<typeof vi.fn<() => Promise<Platform[]>>>;
  listItems: ReturnType<typeof vi.fn>;
  getConfig: ReturnType<typeof vi.fn>;
  getResourceStats: ReturnType<typeof vi.fn<() => Promise<PlatformResourceStats>>>;
  getResourceGraph: ReturnType<typeof vi.fn<() => Promise<ResourceGraph>>>;
  buildMigrationPlan: ReturnType<typeof vi.fn<() => Promise<MigrationPlan>>>;
  migrate: ReturnType<typeof vi.fn<() => Promise<MigrationResult>>>;
};

function createManager(): TestManager {
  return {
    listPlatforms: vi.fn().mockResolvedValue([]),
    listItems: vi.fn().mockResolvedValue([]),
    getConfig: vi.fn().mockResolvedValue([]),
    getResourceStats: vi.fn().mockResolvedValue({
      skills: { enabled: 0, discoverable: 0 },
      mcps: { enabled: 0, discoverable: 0 },
      plugins: { enabled: 0, discoverable: 0 },
    }),
    getResourceGraph: vi.fn().mockResolvedValue(GRAPH_FIXTURE),
    buildMigrationPlan: vi.fn().mockResolvedValue({
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      kind: "skill",
      itemId: "amap-search",
      itemName: "amap-search",
      operationType: "migrate_skill",
      filesToCreate: [],
      filesToModify: [],
      conflicts: [],
      warnings: [],
    }),
    migrate: vi.fn().mockResolvedValue({
      success: true,
      summary: "ok",
      changedFiles: [],
    }),
  };
}

function createOutput() {
  const logs: string[] = [];
  const tables: unknown[] = [];

  return {
    logs,
    tables,
    stdout: {
      log: (...args: unknown[]) => {
        logs.push(args.map((arg) => String(arg)).join(" "));
      },
      table: (value: unknown) => {
        tables.push(value);
      },
    },
  };
}

describe("runCli graph command", () => {
  it("prints help text with graph usage", async () => {
    const output = createOutput();

    await runCli(["--help"], {
      manager: createManager(),
      stdout: output.stdout,
    });

    expect(output.logs.join("\n")).toContain(
      "pnpm cli graph <platformId> [--json] [--kind <platform|global_scope|plugin|mcp|skill|config|secret>]",
    );
  });

  it("prints the default graph summary for a platform", async () => {
    const manager = createManager();
    const output = createOutput();

    await runCli(["graph", "cursor"], {
      manager,
      stdout: output.stdout,
    });

    const rendered = output.logs.join("\n");
    expect(manager.getResourceGraph).toHaveBeenCalledWith("cursor");
    expect(rendered).toContain("Resource Graph Summary");
    expect(rendered).toContain("Platform: cursor");
    expect(rendered).toContain("Generated At: 2026-04-24T10:00:00.000Z");
    expect(rendered).toContain("Totals: nodes=7 edges=1 warnings=1");
    expect(rendered).toContain(
      "Kinds: platform=1 global_scope=1 plugin=1 mcp=1 skill=1 config=1 secret=1",
    );
    expect(rendered).toContain("Warnings:");
    expect(rendered).toContain(
      "secret_raw_value_removed: Raw secret values were omitted from graph output.",
    );
    expect(rendered).not.toContain("secret-raw-should-not-leak");
    expect(output.tables).toHaveLength(0);
  });

  it("filters node summary rows by resource kind", async () => {
    const output = createOutput();

    await runCli(["graph", "cursor", "--kind", "skill"], {
      manager: createManager(),
      stdout: output.stdout,
    });

    expect(output.logs.join("\n")).toContain("Filtered Nodes (skill): 1");
    expect(output.tables).toEqual([
      [
        {
          id: "skill:cursor:amap-search",
          name: "amap-search",
          source: "filesystem",
          enabled: "yes",
          location: "/tmp/cursor/skills/amap-search/SKILL.md",
        },
      ],
    ]);
  });

  it("accepts reordered graph flags and platform aliases", async () => {
    const manager = createManager();

    await runCli(["graph", "--json", "cursor"], {
      manager,
      stdout: createOutput().stdout,
    });
    await runCli(["graph", "--kind", "skill", "cursor"], {
      manager,
      stdout: createOutput().stdout,
    });
    await runCli(["graph", "--platform", "cursor"], {
      manager,
      stdout: createOutput().stdout,
    });

    expect(manager.getResourceGraph).toHaveBeenNthCalledWith(1, "cursor");
    expect(manager.getResourceGraph).toHaveBeenNthCalledWith(2, "cursor");
    expect(manager.getResourceGraph).toHaveBeenNthCalledWith(3, "cursor");
  });

  it("prints the full graph as json without valueRaw", async () => {
    const output = createOutput();

    await runCli(["graph", "cursor", "--json"], {
      manager: createManager(),
      stdout: output.stdout,
    });

    expect(output.tables).toHaveLength(0);
    expect(output.logs).toHaveLength(1);
    expect(JSON.parse(output.logs[0] ?? "")).toEqual(SANITIZED_GRAPH_FIXTURE);
    expect(output.logs[0]).not.toContain("valueRaw");
    expect(output.logs[0]).not.toContain("secret-raw-should-not-leak");
    expect(output.logs[0]).not.toContain("nested-raw-should-not-leak");
    expect(output.logs[0]).not.toContain("global-raw-should-not-leak");
  });

  it("rejects invalid graph kinds with a clear error", async () => {
    const manager = createManager();

    await expect(
      runCli(["graph", "cursor", "--kind", "bad-kind"], {
        manager,
        stdout: createOutput().stdout,
      }),
    ).rejects.toThrow(
      "Invalid --kind 'bad-kind'. Expected one of: platform, global_scope, plugin, mcp, skill, config, secret.",
    );
    expect(manager.getResourceGraph).not.toHaveBeenCalled();
  });

  it("rejects conflicting positional and --platform graph ids", async () => {
    const manager = createManager();

    await expect(
      runCli(["graph", "cursor", "--platform", "codex"], {
        manager,
        stdout: createOutput().stdout,
      }),
    ).rejects.toThrow(
      "Conflicting graph platform ids: positional 'cursor' does not match --platform 'codex'.",
    );
    expect(manager.getResourceGraph).not.toHaveBeenCalled();
  });

  it("rejects graph options with missing values", async () => {
    const manager = createManager();

    await expect(
      runCli(["graph", "cursor", "--platform"], {
        manager,
        stdout: createOutput().stdout,
      }),
    ).rejects.toThrow("Missing --platform <id>.");
    await expect(
      runCli(["graph", "cursor", "--kind"], {
        manager,
        stdout: createOutput().stdout,
      }),
    ).rejects.toThrow("Missing --kind <kind>.");
    expect(manager.getResourceGraph).not.toHaveBeenCalled();
  });

  it("rejects unknown graph options", async () => {
    const manager = createManager();

    await expect(
      runCli(["graph", "cursor", "--kindd"], {
        manager,
        stdout: createOutput().stdout,
      }),
    ).rejects.toThrow("Unknown graph option: --kindd.");
    expect(manager.getResourceGraph).not.toHaveBeenCalled();
  });
});
