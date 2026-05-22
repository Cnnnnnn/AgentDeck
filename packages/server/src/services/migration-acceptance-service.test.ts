import { describe, expect, it, vi } from "vitest";

import type {
  AcceptanceCheck,
  ChangeRecord,
  ConfigEntry,
  ExtensionItem,
  PlatformDetailSnapshot,
  PlatformManager,
} from "@ai-platform-manager/core";

import { MigrationAcceptanceService } from "./migration-acceptance-service.js";

function createRecord(
  resources: ChangeRecord["resources"],
): ChangeRecord {
  return {
    id: "chg_20260523010203_demo",
    type: "migration",
    status: "completed",
    createdAt: "2026-05-23T01:02:03.000Z",
    completedAt: "2026-05-23T01:03:03.000Z",
    sourcePlatform: "cursor",
    targetPlatform: "codex",
    resources,
    plannedFiles: {
      create: [],
      modify: [],
    },
    changedFiles: [],
    backupFiles: [],
  };
}

function createMcp(overrides: Partial<ExtensionItem> = {}): ExtensionItem {
  return {
    id: "search-mcp",
    kind: "mcp",
    name: "Search MCP",
    source: "filesystem",
    location: "/tmp/codex/config.toml",
    enabled: true,
    rawConfigRef: "mcpServers.search",
    configHints: ["SEARCH_REGION"],
    configRequirements: [
      {
        key: "SEARCH_API_KEY",
        category: "manual_required",
      },
    ],
    ...overrides,
  };
}

function createSkill(overrides: Partial<ExtensionItem> = {}): ExtensionItem {
  return {
    id: "demo-skill",
    kind: "skill",
    name: "Demo Skill",
    source: "filesystem",
    location: "/tmp/codex/skills/demo/SKILL.md",
    enabled: true,
    ...overrides,
  };
}

function createConfig(
  key: string,
  valuePreview: string,
  overrides: Partial<ConfigEntry> = {},
): ConfigEntry {
  return {
    key,
    valuePreview,
    valueSource: "file",
    isSecret: false,
    originFile: "/tmp/codex/config.toml",
    ...overrides,
  };
}

function createSnapshot(
  overrides: Partial<PlatformDetailSnapshot> = {},
): PlatformDetailSnapshot {
  return {
    platform: {
      id: "codex",
      name: "Codex",
      status: "installed",
      installEvidence: [],
      configLocations: ["/tmp/codex/config.toml"],
      supportedCapabilities: ["skills", "mcps", "config", "apply"],
    },
    skills: [],
    mcps: [],
    plugins: [],
    config: [],
    stats: {
      skills: {
        enabled: 0,
        discoverable: 0,
      },
      mcps: {
        enabled: 0,
        discoverable: 0,
      },
      plugins: {
        enabled: 0,
        discoverable: 0,
      },
    },
    generatedAt: "2026-05-23T01:04:03.000Z",
    ...overrides,
  };
}

function createService(
  snapshot: PlatformDetailSnapshot,
  options: {
    commandResolver?: (command: string) => Promise<boolean>;
  } = {},
) {
  const platformManager = {
    getPlatformSnapshot: vi.fn().mockResolvedValue(snapshot),
  } as unknown as PlatformManager;

  return {
    service: new MigrationAcceptanceService({ platformManager, ...options }),
    platformManager,
  };
}

function findCheck(
  checks: AcceptanceCheck[],
  kind: AcceptanceCheck["kind"],
): AcceptanceCheck {
  const check = checks.find((candidate) => candidate.kind === kind);

  if (!check) {
    throw new Error(`Missing check ${kind}`);
  }

  return check;
}

describe("MigrationAcceptanceService", () => {
  it("passes when a target MCP resource is detected and required config/url are present", async () => {
    const snapshot = createSnapshot({
      mcps: [createMcp()],
      config: [
        createConfig("SEARCH_API_KEY", "[masked]", {
          isSecret: true,
          valueRaw: "secret-api-key",
          originFile: "/tmp/codex/.env",
        }),
        createConfig("SEARCH_REGION", "us-east-1", {
          originFile: "/tmp/codex/.env",
        }),
        createConfig("mcpServers.search.url", "https://example.test/mcp"),
      ],
    });
    const { service, platformManager } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "search-mcp", name: "Search MCP" }]),
    );

    expect(platformManager.getPlatformSnapshot).toHaveBeenCalledWith("codex");
    expect(report.status).toBe("passed");
    expect(report.summary).toEqual({
      passed: 4,
      warning: 0,
      failed: 0,
      skipped: 0,
      total: 4,
    });
    expect(report.checks.map((check) => check.kind)).toEqual([
      "target_resource_detected",
      "required_config_satisfied",
      "mcp_config_parseable",
      "mcp_lightweight_startable",
    ]);
    expect(findCheck(report.checks, "required_config_satisfied").evidence).toEqual(
      expect.arrayContaining([
        "SEARCH_API_KEY found in /tmp/codex/.env",
        "SEARCH_REGION found in /tmp/codex/.env",
      ]),
    );
  });

  it("detects a target skill by name when the migrated record id differs", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          id: "target-demo-skill",
          name: "Demo Skill",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([
        {
          kind: "skill",
          id: "source-demo-skill",
          name: "Demo Skill",
        },
      ]),
    );

    expect(report.status).toBe("passed");
    expect(findCheck(report.checks, "target_resource_detected")).toMatchObject({
      status: "passed",
      evidence: [
        "skill:target-demo-skill (Demo Skill) found at /tmp/codex/skills/demo/SKILL.md",
      ],
    });
  });

  it("detects a target MCP by name when the migrated record id differs", async () => {
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          id: "target-search-mcp",
          name: "Search MCP",
          configHints: [],
          configRequirements: [],
        }),
      ],
      config: [
        createConfig("mcpServers.search.url", "https://example.test/mcp"),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([
        {
          kind: "mcp",
          id: "source-search-mcp",
          name: "Search MCP",
        },
      ]),
    );

    expect(report.status).toBe("passed");
    expect(findCheck(report.checks, "target_resource_detected")).toMatchObject({
      status: "passed",
      evidence: [
        "mcp:target-search-mcp (Search MCP) found at /tmp/codex/config.toml",
      ],
    });
  });

  it("does not detect a skill when the record id only matches the target name", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          id: "target-demo-skill",
          name: "source-demo-skill",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "source-demo-skill" }]),
    );

    expect(report.status).toBe("failed");
    expect(report.checks).toHaveLength(1);
    expect(findCheck(report.checks, "target_resource_detected")).toMatchObject({
      status: "failed",
    });
  });

  it("does not detect an MCP when the record name only matches the target id", async () => {
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          id: "target-search-mcp",
          name: "Target Search MCP",
          configHints: [],
          configRequirements: [],
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([
        {
          kind: "mcp",
          id: "source-search-mcp",
          name: "target-search-mcp",
        },
      ]),
    );

    expect(report.status).toBe("failed");
    expect(report.checks).toHaveLength(1);
    expect(findCheck(report.checks, "target_resource_detected")).toMatchObject({
      status: "failed",
    });
  });

  it("fails when a migrated resource is missing from the target snapshot", async () => {
    const { service } = createService(createSnapshot());

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "missing-mcp", name: "Missing MCP" }]),
    );

    expect(report.status).toBe("failed");
    expect(report.summary).toEqual({
      passed: 0,
      warning: 0,
      failed: 1,
      skipped: 0,
      total: 1,
    });
    expect(report.checks).toHaveLength(1);
    expect(report.checks[0]).toMatchObject({
      kind: "target_resource_detected",
      status: "failed",
    });
  });

  it("warns with copy-env remediation when manual config is missing", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          configRequirements: [
            {
              key: "DEMO_API_TOKEN",
              category: "manual_required",
            },
          ],
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "demo-skill" }]),
    );

    const configCheck = findCheck(report.checks, "required_config_satisfied");
    expect(report.status).toBe("warning");
    expect(configCheck).toMatchObject({
      status: "warning",
      remediation: [
        {
          type: "copy_env_snippet",
          label: "Add DEMO_API_TOKEN to config",
          configKey: "DEMO_API_TOKEN",
          snippet: "DEMO_API_TOKEN=",
        },
      ],
    });
    expect(configCheck.evidence).toEqual([
      "DEMO_API_TOKEN missing from target config",
    ]);
  });

  it("satisfies required config when the actual config key ends with the required key", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          configRequirements: [
            {
              key: "SEARCH_API_KEY",
              category: "manual_required",
            },
          ],
        }),
      ],
      config: [
        createConfig("PREFIX_SEARCH_API_KEY", "[masked]", {
          isSecret: true,
          originFile: "/tmp/codex/.env",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "demo-skill" }]),
    );

    expect(report.status).toBe("passed");
    expect(findCheck(report.checks, "required_config_satisfied")).toMatchObject({
      status: "passed",
      evidence: ["PREFIX_SEARCH_API_KEY found in /tmp/codex/.env"],
    });
  });

  it("satisfies required config when the actual config key contains the required key", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          configRequirements: [
            {
              key: "SEARCH_API_KEY",
              category: "manual_required",
            },
          ],
        }),
      ],
      config: [
        createConfig("X_SEARCH_API_KEY_Y", "[masked]", {
          isSecret: true,
          originFile: "/tmp/codex/.env",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "demo-skill" }]),
    );

    expect(report.status).toBe("passed");
    expect(findCheck(report.checks, "required_config_satisfied")).toMatchObject({
      status: "passed",
      evidence: ["X_SEARCH_API_KEY_Y found in /tmp/codex/.env"],
    });
  });

  it("does not let a shorter config key satisfy a longer required key", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          configRequirements: [
            {
              key: "SEARCH_API_KEY",
              category: "manual_required",
            },
          ],
        }),
      ],
      config: [
        createConfig("API_KEY", "[masked]", {
          isSecret: true,
          originFile: "/tmp/codex/.env",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "demo-skill" }]),
    );

    const configCheck = findCheck(report.checks, "required_config_satisfied");
    expect(report.status).toBe("warning");
    expect(configCheck).toMatchObject({
      status: "warning",
      remediation: [
        {
          type: "copy_env_snippet",
          label: "Add SEARCH_API_KEY to config",
          configKey: "SEARCH_API_KEY",
          snippet: "SEARCH_API_KEY=",
        },
      ],
    });
    expect(configCheck.evidence).toEqual([
      "SEARCH_API_KEY missing from target config",
    ]);
  });

  it("validates HTTP URLs without fetching remote endpoints", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network should not be called"));
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          configHints: [],
          configRequirements: [],
        }),
      ],
      config: [
        createConfig("mcpServers.search.url", "https://remote.example.test/mcp"),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "search-mcp" }]),
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(findCheck(report.checks, "mcp_lightweight_startable")).toMatchObject({
      status: "passed",
    });
    fetchSpy.mockRestore();
  });

  it("warns when an MCP command is not resolvable", async () => {
    const commandResolver = vi.fn(async (_command: string) => false);
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          rawConfigRef: "mcpServers.local",
          configHints: [],
          configRequirements: [],
        }),
      ],
      config: [
        createConfig(
          "mcpServers.local.command",
          "agentdeck-command-that-should-not-exist",
        ),
      ],
    });
    const { service } = createService(snapshot, { commandResolver });

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "search-mcp" }]),
    );

    expect(commandResolver).toHaveBeenCalledWith(
      "agentdeck-command-that-should-not-exist",
    );
    expect(findCheck(report.checks, "mcp_lightweight_startable")).toMatchObject({
      status: "warning",
      remediation: [
        {
          type: "open_config",
          label: "Review MCP command config",
          configKey: "mcpServers.local.command",
        },
      ],
    });
  });

  it("passes command validation when an injected resolver resolves the command", async () => {
    const commandResolver = vi.fn(async (_command: string) => true);
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          rawConfigRef: "mcpServers.local",
          configHints: [],
          configRequirements: [],
        }),
      ],
      config: [
        createConfig("mcpServers.local.command", "agentdeck-local-mcp"),
      ],
    });
    const { service } = createService(snapshot, { commandResolver });

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "search-mcp" }]),
    );

    expect(commandResolver).toHaveBeenCalledWith("agentdeck-local-mcp");
    expect(findCheck(report.checks, "mcp_lightweight_startable")).toMatchObject({
      status: "passed",
      evidence: [
        "mcpServers.local.command in /tmp/codex/config.toml resolves through the configured command resolver",
      ],
    });
  });

  it("handles Codex-style quoted MCP raw config refs with injected command resolution", async () => {
    const commandResolver = vi.fn(async (_command: string) => true);
    const snapshot = createSnapshot({
      mcps: [
        createMcp({
          id: "banking-fe-mcp",
          name: "Banking FE MCP",
          rawConfigRef: "mcp_servers.\"Banking FE MCP\"",
          configHints: [],
          configRequirements: [],
        }),
      ],
      config: [
        createConfig(
          "mcp_servers.\"Banking FE MCP\".command",
          "banking-fe-mcp",
        ),
      ],
    });
    const { service } = createService(snapshot, { commandResolver });

    const report = await service.runAcceptance(
      createRecord([{ kind: "mcp", id: "banking-fe-mcp" }]),
    );

    expect(commandResolver).toHaveBeenCalledWith("banking-fe-mcp");
    expect(findCheck(report.checks, "mcp_lightweight_startable")).toMatchObject({
      status: "passed",
      evidence: [
        "mcp_servers.\"Banking FE MCP\".command in /tmp/codex/config.toml resolves through the configured command resolver",
      ],
    });
  });

  it("keeps raw secret values out of serialized acceptance reports", async () => {
    const snapshot = createSnapshot({
      skills: [
        createSkill({
          configHints: ["DEMO_API_TOKEN"],
        }),
      ],
      config: [
        createConfig("DEMO_API_TOKEN", "[masked]", {
          isSecret: true,
          valueRaw: "raw-secret-value-that-must-not-leak",
          originFile: "/tmp/codex/.env",
        }),
      ],
    });
    const { service } = createService(snapshot);

    const report = await service.runAcceptance(
      createRecord([{ kind: "skill", id: "demo-skill" }]),
    );
    const serialized = JSON.stringify(report);

    expect(serialized).not.toContain("valueRaw");
    expect(serialized).not.toContain("raw-secret-value-that-must-not-leak");
    expect(serialized).toContain("DEMO_API_TOKEN");
  });
});
