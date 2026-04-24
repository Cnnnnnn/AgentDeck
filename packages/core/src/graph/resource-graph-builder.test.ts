import { describe, expect, it } from "vitest";

import type {
  BuildResourceGraphInput,
  ResourceEdge,
  ResourceGraph,
  ResourceNode,
} from "../types.js";
import { buildResourceGraph } from "./resource-graph-builder.js";

const GENERATED_AT = "2026-04-24T08:00:00.000Z";

function createBaseInput(): BuildResourceGraphInput {
  return {
    platform: {
      id: "cursor",
      name: "Cursor",
      status: "installed",
      installEvidence: ["/Applications/Cursor.app"],
      configLocations: [
        "/Users/test/.cursor",
        "/Users/test/.cursor/mcp.json",
      ],
      supportedCapabilities: ["skills", "mcps", "plugins", "config"],
    },
    plugins: [
      {
        id: "plugin-a",
        kind: "plugin",
        name: "Plugin A",
        source: "registry",
        location: "/Users/test/.cursor/plugins/plugin-a/plugin.json",
        enabled: true,
        pluginKey: "plugin-a",
        rawConfigRef: "PLUGIN_A_TOKEN",
        configHints: ["plugin_a_endpoint"],
        configRequirements: [
          {
            key: "PLUGIN_A_TOKEN",
            category: "manual_required",
          },
        ],
      },
      {
        id: "plugin-tool",
        kind: "plugin",
        name: "Plugin Tool",
        source: "registry",
        location: "/Users/test/.cursor/plugins/plugin-a/tools/tool.json",
        enabled: true,
        description: "core tool",
      },
      {
        id: "plugin-tool-shadow",
        kind: "plugin",
        name: "Plugin Tool",
        source: "registry",
        location: "/opt/cache/plugins/plugin-a/tools/tool.json",
        enabled: true,
        rawConfigRef: "plugin-a",
        description: "core tool",
      },
      {
        id: "plugin-tool-weak",
        kind: "plugin",
        name: "Plugin Tool",
        source: "filesystem",
        location: "/tmp/external/plugin-tool.json",
        enabled: true,
        description: "core tool",
      },
    ],
    mcps: [
      {
        id: "amap",
        kind: "mcp",
        name: "amap",
        source: "registry",
        location: "/Users/test/.cursor/mcp/amap.json",
        enabled: true,
        rawConfigRef: "AMAP_MAPS_API_KEY",
        configHints: ["maps_api_key"],
        configRequirements: [
          {
            key: "AMAP_MAPS_API_KEY",
            category: "manual_required",
          },
        ],
      },
    ],
    skills: [
      {
        id: "amap-search",
        kind: "skill",
        name: "amap-search",
        source: "filesystem",
        location: "/Users/test/.cursor/skills/amap-search/SKILL.md",
        enabled: true,
        ownerMcp: "amap",
        rawConfigRef: "AMAP_MAPS_API_KEY",
        configHints: ["maps_api_key", "AMAP_MAPS_API_KEY"],
        configRequirements: [
          {
            key: "AMAP_MAPS_API_KEY",
            category: "manual_required",
          },
        ],
      },
    ],
    config: [
      {
        key: "AMAP_MAPS_API_KEY",
        valuePreview: "sk-****1234",
        valueRaw: "sk-test-raw-secret-1234",
        valueSource: "env",
        isSecret: true,
        secretType: "api_key",
        originFile: "/Users/test/.cursor/.env",
      },
      {
        key: "maps_api_key",
        valuePreview: "maps-****5678",
        valueRaw: "maps-test-raw-secret-5678",
        valueSource: "mcp.json",
        isSecret: true,
        secretType: "api_key",
        originFile: "/Users/test/.cursor/mcp.json",
      },
      {
        key: "PLUGIN_A_TOKEN",
        valuePreview: "plugin-****abcd",
        valueRaw: "plugin-test-raw-secret-abcd",
        valueSource: "plugin-env",
        isSecret: true,
        secretType: "token",
        originFile: "/Users/test/.cursor/plugins/plugin-a/.env",
      },
      {
        key: "plugin_a_endpoint",
        valuePreview: "https://plugin.example",
        valueSource: "plugin.json",
        isSecret: false,
        originFile: "/Users/test/.cursor/plugins/plugin-a/plugin.json",
      },
    ],
    generatedAt: GENERATED_AT,
  };
}

function createInput(
  overrides: Partial<BuildResourceGraphInput> = {},
): BuildResourceGraphInput {
  return {
    ...createBaseInput(),
    ...overrides,
  };
}

function getNode(graph: ResourceGraph, id: string): ResourceNode {
  const node = graph.nodes.find((item: ResourceNode) => item.id === id);
  expect(node, `missing node ${id}`).toBeDefined();
  return node!;
}

function getEdge(
  graph: ResourceGraph,
  match: Pick<ResourceEdge, "from" | "to" | "type" | "reason">,
): ResourceEdge {
  const edge = graph.edges.find(
    (item: ResourceEdge) =>
      item.from === match.from &&
      item.to === match.to &&
      item.type === match.type &&
      item.reason === match.reason,
  );
  expect(edge, `missing edge ${JSON.stringify(match)}`).toBeDefined();
  return edge!;
}

describe("buildResourceGraph", () => {
  it("creates stable nodes and platform inventory edges", () => {
    const input = createInput();
    const graph = buildResourceGraph(input);

    expect(buildResourceGraph(input)).toEqual(graph);
    expect(graph.platformId).toBe("cursor");
    expect(graph.generatedAt).toBe(GENERATED_AT);

    expect(getNode(graph, "platform:cursor")).toMatchObject({
      kind: "platform",
      name: "Cursor",
      metadata: {
        installEvidenceCount: 1,
        configLocationCount: 2,
      },
    });
    expect(getNode(graph, "mcp:cursor:amap")).toMatchObject({
      kind: "mcp",
      platformId: "cursor",
      rawRef: "AMAP_MAPS_API_KEY",
    });
    expect(getNode(graph, "skill:cursor:amap-search")).toMatchObject({
      kind: "skill",
      rawRef: "AMAP_MAPS_API_KEY",
      metadata: {
        ownerMcp: "amap",
        configHintCount: 2,
      },
    });
    expect(getNode(graph, "plugin:cursor:plugin-a")).toMatchObject({
      kind: "plugin",
      rawRef: "PLUGIN_A_TOKEN",
      metadata: {
        pluginKey: "plugin-a",
      },
    });

    expect(
      getEdge(graph, {
        from: "platform:cursor",
        to: "plugin:cursor:plugin-a",
        type: "contains",
        reason: "platform_inventory",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["/Users/test/.cursor/plugins/plugin-a/plugin.json"],
    });
    expect(
      getEdge(graph, {
        from: "platform:cursor",
        to: "mcp:cursor:amap",
        type: "contains",
        reason: "platform_inventory",
      }).confidence,
    ).toBe(1);
    expect(
      getEdge(graph, {
        from: "platform:cursor",
        to: "skill:cursor:amap-search",
        type: "contains",
        reason: "platform_inventory",
      }).confidence,
    ).toBe(1);
  });

  it("connects MCP ownership and migration closure edges", () => {
    const graph = buildResourceGraph(createInput());

    expect(
      getEdge(graph, {
        from: "mcp:cursor:amap",
        to: "skill:cursor:amap-search",
        type: "owns",
        reason: "explicit_owner_mcp",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["amap"],
    });

    expect(
      getEdge(graph, {
        from: "mcp:cursor:amap",
        to: "skill:cursor:amap-search",
        type: "migrates_with",
        reason: "explicit_owner_mcp",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["amap"],
    });
  });

  it("connects plugin-contained child resources from path evidence and pluginKey refs", () => {
    const graph = buildResourceGraph(createInput());

    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-a",
        to: "plugin:cursor:plugin-tool",
        type: "contains",
        reason: "path_containment",
      }),
    ).toMatchObject({
      confidence: 0.9,
      evidence: ["/Users/test/.cursor/plugins/plugin-a/tools/tool.json"],
    });
    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-a",
        to: "plugin:cursor:plugin-tool-shadow",
        type: "contains",
        reason: "raw_config_ref",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["plugin-a"],
    });
  });

  it("connects plugin mcp and skill config relationships without leaking raw values", () => {
    const graph = buildResourceGraph(createInput());

    const amapSecretNodeId =
      "secret:cursor:%2FUsers%2Ftest%2F.cursor%2F.env%3AAMAP_MAPS_API_KEY";
    const mapsHintSecretNodeId =
      "secret:cursor:%2FUsers%2Ftest%2F.cursor%2Fmcp.json%3Amaps_api_key";
    const pluginSecretNodeId =
      "secret:cursor:%2FUsers%2Ftest%2F.cursor%2Fplugins%2Fplugin-a%2F.env%3APLUGIN_A_TOKEN";
    const pluginConfigNodeId =
      "config:cursor:%2FUsers%2Ftest%2F.cursor%2Fplugins%2Fplugin-a%2Fplugin.json%3Aplugin_a_endpoint";

    expect(getNode(graph, pluginSecretNodeId)).toMatchObject({
      kind: "secret",
      name: "PLUGIN_A_TOKEN",
      metadata: {
        valuePreview: "plugin-****abcd",
        valueSource: "plugin-env",
        originFile: "/Users/test/.cursor/plugins/plugin-a/.env",
        isSecret: true,
        secretType: "token",
      },
    });
    expect(getNode(graph, pluginConfigNodeId)).toMatchObject({
      kind: "config",
      name: "plugin_a_endpoint",
      metadata: {
        valuePreview: "https://plugin.example",
        valueSource: "plugin.json",
        originFile: "/Users/test/.cursor/plugins/plugin-a/plugin.json",
        isSecret: false,
      },
    });
    expect(getNode(graph, amapSecretNodeId).metadata).not.toHaveProperty("valueRaw");
    expect(getNode(graph, mapsHintSecretNodeId).metadata).not.toHaveProperty("valueRaw");
    expect(getNode(graph, pluginSecretNodeId).metadata).not.toHaveProperty("valueRaw");

    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-a",
        to: pluginSecretNodeId,
        type: "requires_config",
        reason: "config_requirement",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["PLUGIN_A_TOKEN"],
    });
    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-a",
        to: pluginSecretNodeId,
        type: "uses_config",
        reason: "raw_config_ref",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["PLUGIN_A_TOKEN"],
    });
    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-a",
        to: pluginConfigNodeId,
        type: "uses_config",
        reason: "config_hint",
      }),
    ).toMatchObject({
      confidence: 0.85,
      evidence: ["plugin_a_endpoint"],
    });

    expect(
      getEdge(graph, {
        from: "mcp:cursor:amap",
        to: amapSecretNodeId,
        type: "requires_config",
        reason: "config_requirement",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["AMAP_MAPS_API_KEY"],
    });
    expect(
      getEdge(graph, {
        from: "mcp:cursor:amap",
        to: amapSecretNodeId,
        type: "uses_config",
        reason: "raw_config_ref",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["AMAP_MAPS_API_KEY"],
    });
    expect(
      getEdge(graph, {
        from: "mcp:cursor:amap",
        to: mapsHintSecretNodeId,
        type: "uses_config",
        reason: "config_hint",
      }),
    ).toMatchObject({
      confidence: 0.85,
      evidence: ["maps_api_key"],
    });

    expect(
      getEdge(graph, {
        from: "skill:cursor:amap-search",
        to: amapSecretNodeId,
        type: "requires_config",
        reason: "config_requirement",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["AMAP_MAPS_API_KEY"],
    });
    expect(
      getEdge(graph, {
        from: "skill:cursor:amap-search",
        to: mapsHintSecretNodeId,
        type: "uses_config",
        reason: "config_hint",
      }),
    ).toMatchObject({
      confidence: 0.85,
      evidence: ["maps_api_key"],
    });
    expect(
      getEdge(graph, {
        from: "skill:cursor:amap-search",
        to: amapSecretNodeId,
        type: "uses_config",
        reason: "raw_config_ref",
      }),
    ).toMatchObject({
      confidence: 1,
      evidence: ["AMAP_MAPS_API_KEY"],
    });

    expect(JSON.stringify(graph)).not.toContain("sk-test-raw-secret-1234");
    expect(JSON.stringify(graph)).not.toContain("maps-test-raw-secret-5678");
    expect(JSON.stringify(graph)).not.toContain("plugin-test-raw-secret-abcd");
  });

  it("uses stronger duplicate signatures and reports total duplicate stats", () => {
    const graph = buildResourceGraph(
      createInput({
        skills: [
          ...createBaseInput().skills,
          {
            id: "orphan-skill",
            kind: "skill",
            name: "orphan-skill",
            source: "filesystem",
            location: "/Users/test/.cursor/skills/orphan/SKILL.md",
            enabled: true,
            ownerMcp: "missing-mcp",
          },
        ],
      }),
    );

    expect(
      getEdge(graph, {
        from: "plugin:cursor:plugin-tool",
        to: "plugin:cursor:plugin-tool-shadow",
        type: "duplicates",
        reason: "duplicate_signature",
      }),
    ).toMatchObject({
      confidence: 0.8,
      evidence: [expect.stringMatching(
        /^plugin\|plugin tool\|registry\|tool json\|plugin a tools\|none\|none\|[a-z0-9]+$/,
      )],
    });
    expect(
      graph.edges.some(
        (edge) =>
          edge.type === "duplicates" &&
          (edge.from === "plugin:cursor:plugin-tool-weak" ||
            edge.to === "plugin:cursor:plugin-tool-weak"),
      ),
    ).toBe(false);

    expect(graph.warnings).toContainEqual(
      expect.objectContaining({
        code: "duplicate_resource",
        nodeIds: [
          "plugin:cursor:plugin-tool",
          "plugin:cursor:plugin-tool-shadow",
        ],
      }),
    );
    expect(
      graph.warnings.some(
        (warning) =>
          warning.code === "duplicate_resource" &&
          warning.nodeIds.includes("plugin:cursor:plugin-tool-weak"),
      ),
    ).toBe(false);
    expect(graph.warnings).toContainEqual(
      expect.objectContaining({
        code: "unresolved_owner_mcp",
        nodeIds: ["skill:cursor:orphan-skill"],
      }),
    );

    expect(graph.stats).toMatchObject({
      platformCount: 1,
      pluginCount: 4,
      mcpCount: 1,
      skillCount: 2,
      configCount: 1,
      secretCount: 3,
      totalNodeCount: 12,
      totalEdgeCount: 25,
      totalWarningCount: 5,
      duplicateNodeCount: 2,
      duplicateEdgeCount: 1,
      duplicateGroupCount: 1,
      unresolvedSkillCount: 1,
      lowConfidenceEdgeCount: 4,
    });
  });
});
