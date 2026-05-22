import { describe, expect, it } from "vitest";

import type { PlatformDetailSnapshot, ResourceGraph } from "../types.js";
import { buildHealthReport } from "./health-report-builder.js";

const GENERATED_AT = "2026-05-22T01:02:03.000Z";

function createSnapshot(): PlatformDetailSnapshot {
  return {
    platform: {
      id: "cursor",
      name: "Cursor",
      status: "installed",
      installEvidence: ["/Applications/Cursor.app"],
      configLocations: ["/Users/test/.cursor/.env"],
      supportedCapabilities: ["skills", "mcps", "plugins", "config"],
    },
    plugins: [],
    mcps: [
      {
        id: "ready-mcp",
        kind: "mcp",
        name: "Ready MCP",
        source: "registry",
        location: "/Users/test/.cursor/mcp/ready-mcp.json",
        enabled: true,
      },
    ],
    skills: [
      {
        id: "skill-missing-config",
        kind: "skill",
        name: "Skill Missing Config",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/missing/SKILL.md",
        enabled: true,
        configRequirements: [
          {
            key: "MISSING_ACCESS_KEY",
            category: "manual_required",
          },
        ],
      },
      {
        id: "skill-ready",
        kind: "skill",
        name: "Skill Ready",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/ready/SKILL.md",
        enabled: true,
        ownerMcp: "ready-mcp",
        configRequirements: [
          {
            key: "CLIENT_SECRET",
            category: "manual_required",
          },
        ],
      },
      {
        id: "skill-orphan",
        kind: "skill",
        name: "Skill Orphan",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/orphan/SKILL.md",
        enabled: true,
        ownerMcp: "missing-mcp",
      },
    ],
    config: [
      {
        key: "openai_api_key",
        valuePreview: "sk-****1234",
        valueRaw: "sk-live-real-secret-1234",
        valueSource: "env",
        isSecret: true,
        secretType: "api_key",
        originFile: "/Users/test/.cursor/.env",
      },
      {
        key: "CLIENT_SECRET",
        valuePreview: "client-secret-raw-value",
        valueSource: "env",
        isSecret: false,
        originFile: "/Users/test/.cursor/.env",
      },
    ],
    stats: {
      skills: {
        enabled: 3,
        discoverable: 3,
      },
      mcps: {
        enabled: 1,
        discoverable: 1,
      },
      plugins: {
        enabled: 0,
        discoverable: 0,
      },
    },
    generatedAt: GENERATED_AT,
  };
}

function createGraph(): ResourceGraph {
  return {
    platformId: "cursor",
    generatedAt: GENERATED_AT,
    nodes: [
      {
        id: "mcp:cursor:ready-mcp",
        kind: "mcp",
        name: "Ready MCP",
        platformId: "cursor",
        source: "registry",
        location: "/Users/test/.cursor/mcp/ready-mcp.json",
        enabled: true,
      },
      {
        id: "skill:cursor:skill-ready",
        kind: "skill",
        name: "Skill Ready",
        platformId: "cursor",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/ready/SKILL.md",
        enabled: true,
      },
      {
        id: "skill:cursor:skill-orphan",
        kind: "skill",
        name: "Skill Orphan",
        platformId: "cursor",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/orphan/SKILL.md",
        enabled: true,
      },
    ],
    edges: [
      {
        id: "owns:mcp:cursor:ready-mcp->skill:cursor:skill-ready:explicit_owner_mcp",
        from: "mcp:cursor:ready-mcp",
        to: "skill:cursor:skill-ready",
        type: "owns",
        reason: "explicit_owner_mcp",
        confidence: 1,
        evidence: ["ready-mcp"],
      },
      {
        id: "uses_config:skill:cursor:skill-ready->config:cursor:client-secret:config_hint",
        from: "skill:cursor:skill-ready",
        to: "config:cursor:client-secret",
        type: "uses_config",
        reason: "config_hint",
        confidence: 0.6,
        evidence: ["CLIENT_SECRET"],
      },
    ],
    warnings: [
      {
        code: "unresolved_owner_mcp",
        message:
          'Unable to resolve owner MCP "missing-mcp" for skill "skill-orphan".',
        nodeIds: ["skill:cursor:skill-orphan"],
      },
      {
        code: "duplicate_resource",
        message: 'Duplicate resources detected for signature "skill|ready".',
        nodeIds: [
          "skill:cursor:skill-ready",
          "skill:cursor:skill-orphan",
        ],
      },
    ],
    stats: {
      platformCount: 1,
      pluginCount: 0,
      mcpCount: 1,
      skillCount: 2,
      configCount: 1,
      secretCount: 1,
      totalNodeCount: 3,
      totalEdgeCount: 2,
      totalWarningCount: 2,
      duplicateNodeCount: 2,
      duplicateEdgeCount: 1,
      duplicateGroupCount: 1,
      unresolvedSkillCount: 1,
      lowConfidenceEdgeCount: 1,
    },
  };
}

describe("buildHealthReport", () => {
  it("builds diagnostics from snapshot and graph signals without leaking raw secrets", () => {
    const report = buildHealthReport({
      snapshot: createSnapshot(),
      graph: createGraph(),
    });

    expect(report.platformId).toBe("cursor");
    expect(report.generatedAt).toBe(GENERATED_AT);
    expect(report.summary).toEqual({
      score: 46,
      blockerCount: 1,
      warningCount: 4,
      suggestionCount: 1,
      healthyCount: 1,
    });

    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: "blocker",
          category: "missing_required_config",
          resourceRefs: [
            expect.objectContaining({
              id: "skill:skill-missing-config",
              kind: "skill",
              name: "Skill Missing Config",
            }),
          ],
          configRefs: [
            expect.objectContaining({
              key: "MISSING_ACCESS_KEY",
              originFile: "/Users/test/.cursor/.env",
              isSecret: true,
              valuePreview: "",
            }),
          ],
          actions: [
            expect.objectContaining({
              type: "copy_env_snippet",
              configKey: "MISSING_ACCESS_KEY",
              snippet: "MISSING_ACCESS_KEY=",
            }),
          ],
        }),
        expect.objectContaining({
          severity: "warning",
          category: "unresolved_owner",
          actions: [
            expect.objectContaining({
              type: "open_graph_focus",
              graphNodeIds: ["skill:cursor:skill-orphan"],
            }),
          ],
        }),
        expect.objectContaining({
          severity: "warning",
          category: "duplicate_resource",
        }),
        expect.objectContaining({
          severity: "warning",
          category: "unresolved_owner",
          title: "Low-confidence resource mappings need review",
        }),
        expect.objectContaining({
          severity: "warning",
          category: "secret_exposure",
          configRefs: [
            expect.objectContaining({
              key: "CLIENT_SECRET",
              valuePreview: "[sensitive-looking value hidden]",
            }),
          ],
          evidence: [
            "key=CLIENT_SECRET",
            "originFile=/Users/test/.cursor/.env",
          ],
        }),
        expect.objectContaining({
          severity: "suggestion",
          category: "migration_conflict",
        }),
        expect.objectContaining({
          severity: "healthy",
          category: "healthy_dependency",
          resourceRefs: [
            expect.objectContaining({
              id: "skill:skill-ready",
              kind: "skill",
              name: "Skill Ready",
            }),
            expect.objectContaining({
              id: "mcp:ready-mcp",
              kind: "mcp",
              name: "Ready MCP",
            }),
          ],
          configRefs: [
            expect.objectContaining({
              key: "CLIENT_SECRET",
              isSecret: false,
              valuePreview: "[sensitive-looking value hidden]",
            }),
          ],
        }),
      ]),
    );

    const serialized = JSON.stringify(report);
    expect(serialized).not.toContain("valueRaw");
    expect(serialized).not.toContain("sk-live-real-secret-1234");
    expect(serialized).not.toContain("client-secret-raw-value");
  });
});
