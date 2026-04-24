# Resource Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the first Resource Graph slice: core graph model, graph builder, server API, CLI output, Tauri bridge, and web API client, without changing the current UI data source yet.

**Architecture:** Keep existing adapters unchanged. `PlatformManager` gathers platform, skill, MCP, plugin, config, and stats data, then delegates relationship construction to a focused core graph builder. Server, CLI, Tauri, and web expose the same graph as a read-only, secret-safe view.

**Tech Stack:** TypeScript, Vitest, Fastify, React/Vite client API layer, Tauri Rust command bridge, pnpm workspace scripts.

---

## Scope

This plan implements only Stage 1 from `docs/superpowers/specs/2026-04-24-resource-graph-design.md`.

Included:

- Graph types in `packages/core`.
- Pure graph builder in `packages/core`.
- `PlatformManager.getResourceGraph(id)`.
- `GET /platforms/:id/graph`.
- `pnpm cli graph --platform <id> --json`.
- Tauri `get_resource_graph(platform)` command.
- Web `getResourceGraph(id)` API helper.
- Tests proving graph relationships and secret safety.

Excluded from this plan:

- Replacing the current Skill/MCP/plugin UI with graph-driven rendering.
- Migration wizard v2.
- Config Doctor page.
- Automatic repair flows.
- Persistent graph cache.

## File Structure

- Create `packages/core/src/graph/resource-graph-builder.ts`
  - Owns graph node creation, edge creation, relationship confidence, warnings, and secret-safe config node projection.
- Create `packages/core/src/graph/resource-graph-builder.test.ts`
  - Unit tests for plugin containment, MCP ownership, config edges, duplicate edges, and `valueRaw` exclusion.
- Modify `packages/core/src/types.ts`
  - Adds graph model types and builder input type.
- Modify `packages/core/src/index.ts`
  - Exports graph types and `buildResourceGraph`.
- Modify `packages/core/src/platforms/platform-manager.ts`
  - Adds `getResourceGraph(id)` as the orchestration point.
- Modify `packages/core/src/platforms/platform-manager.test.ts`
  - Tests manager orchestration and unknown platform behavior.
- Modify `packages/server/src/routes/platform-details.ts`
  - Adds `GET /platforms/:id/graph`.
- Modify `packages/server/src/routes/platform-details.test.ts`
  - Tests graph route and confirms graph JSON does not contain raw secret values.
- Modify `packages/cli/src/index.ts`
  - Adds `graph` command.
- Modify `packages/desktop-tauri/src-tauri/src/main.rs`
  - Adds `get_resource_graph` command that calls CLI graph output.
- Modify `packages/web/src/lib/api.ts`
  - Adds `getResourceGraph(id)` helper.
- Modify `README.md`
  - Documents graph API and CLI usage.

---

### Task 1: Add Core Graph Types

**Files:**

- Modify: `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Add graph type definitions**

Add these exports after `PlatformResourceStats` in `packages/core/src/types.ts`:

```ts
export type ResourceNodeKind =
  | "platform"
  | "global_scope"
  | "plugin"
  | "mcp"
  | "skill"
  | "config"
  | "secret";

export type ResourceEdgeType =
  | "contains"
  | "owns"
  | "requires_config"
  | "uses_config"
  | "declares"
  | "duplicates"
  | "migrates_with"
  | "conflicts_with";

export type ResourceEdgeReason =
  | "platform_inventory"
  | "path_containment"
  | "raw_config_ref"
  | "explicit_owner_mcp"
  | "config_requirement"
  | "config_hint"
  | "name_heuristic"
  | "duplicate_signature";

export interface ResourceNode {
  id: string;
  kind: ResourceNodeKind;
  name: string;
  platformId: string;
  source: string;
  location?: string;
  enabled?: boolean;
  status?: PlatformStatus;
  rawRef?: string;
  description?: string;
  configRequirements?: SkillConfigRequirement[];
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ResourceEdge {
  id: string;
  from: string;
  to: string;
  type: ResourceEdgeType;
  confidence: number;
  reason: ResourceEdgeReason;
  evidence: string[];
}

export interface ResourceGraphStats {
  platformCount: number;
  pluginCount: number;
  mcpCount: number;
  skillCount: number;
  configCount: number;
  secretCount: number;
  unresolvedSkillCount: number;
  lowConfidenceEdgeCount: number;
}

export interface ResourceGraphWarning {
  code:
    | "unresolved_owner_mcp"
    | "low_confidence_mapping"
    | "duplicate_resource"
    | "secret_raw_value_removed";
  message: string;
  nodeIds: string[];
}

export interface ResourceGraph {
  platformId: string;
  generatedAt: string;
  nodes: ResourceNode[];
  edges: ResourceEdge[];
  warnings: ResourceGraphWarning[];
  stats: ResourceGraphStats;
}

export interface BuildResourceGraphInput {
  platform: Platform;
  skills: ExtensionItem[];
  mcps: ExtensionItem[];
  plugins: ExtensionItem[];
  config: ConfigEntry[];
  stats?: PlatformResourceStats;
  generatedAt?: string;
}
```

- [ ] **Step 2: Export graph types from core index**

Update `packages/core/src/index.ts` type exports to include:

```ts
  BuildResourceGraphInput,
  ResourceEdge,
  ResourceEdgeReason,
  ResourceEdgeType,
  ResourceGraph,
  ResourceGraphStats,
  ResourceGraphWarning,
  ResourceNode,
  ResourceNodeKind,
```

- [ ] **Step 3: Run typecheck for core**

Run:

```bash
pnpm --filter @ai-platform-manager/core typecheck
```

Expected:

```text
> @ai-platform-manager/core@0.1.0 typecheck
> tsc -p tsconfig.json --noEmit
```

- [ ] **Step 4: Commit**

```bash
git add packages/core/src/types.ts packages/core/src/index.ts
git commit -m "Add Resource Graph core types"
```

---

### Task 2: Implement Pure Resource Graph Builder

**Files:**

- Create: `packages/core/src/graph/resource-graph-builder.ts`
- Create: `packages/core/src/graph/resource-graph-builder.test.ts`
- Modify: `packages/core/src/index.ts`

- [ ] **Step 1: Write failing graph builder tests**

Create `packages/core/src/graph/resource-graph-builder.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import type { BuildResourceGraphInput } from "../types.js";
import { buildResourceGraph } from "./resource-graph-builder.js";

const baseInput: BuildResourceGraphInput = {
  platform: {
    id: "cursor",
    name: "Cursor",
    status: "installed",
    installEvidence: ["/Applications/Cursor.app"],
    configLocations: ["/Users/test/.cursor/mcp.json"],
    supportedCapabilities: ["skills", "mcps", "plugins", "config"],
  },
  plugins: [
    {
      id: "plugin/cursor/project/plugin-a",
      kind: "plugin",
      name: "Plugin A",
      source: "plugin",
      location: "/Users/test/.cursor/plugins/plugin-a/plugin.json",
      rawConfigRef: "projectMcpPlugins.plugin-a",
      enabled: true,
    },
  ],
  mcps: [
    {
      id: "mcp/amap",
      kind: "mcp",
      name: "amap",
      source: "settings",
      location: "/Users/test/.cursor/mcp.json",
      rawConfigRef: "mcpServers.amap",
      enabled: true,
    },
  ],
  skills: [
    {
      id: "skill/amap-search",
      kind: "skill",
      name: "amap-search",
      description: "Search maps through amap MCP.",
      ownerMcp: "amap",
      source: "filesystem",
      location: "/Users/test/.cursor/skills/amap-search/SKILL.md",
      enabled: true,
      configHints: ["AMAP_MAPS_API_KEY"],
      configRequirements: [
        {
          key: "AMAP_MAPS_API_KEY",
          category: "manual_required",
        },
      ],
    },
    {
      id: "skill/plugin-tool",
      kind: "skill",
      name: "plugin-tool",
      source: "plugin",
      location: "/Users/test/.cursor/plugins/plugin-a/skills/plugin-tool/SKILL.md",
      enabled: true,
    },
    {
      id: "skill/plugin-tool-copy",
      kind: "skill",
      name: "plugin-tool",
      source: "filesystem",
      location: "/Users/test/.cursor/skills/plugin-tool/SKILL.md",
      enabled: true,
    },
  ],
  config: [
    {
      key: "mcpServers.amap.url",
      valuePreview: "https://mcp.example.com?key=***",
      valueRaw: "https://mcp.example.com?key=secret",
      valueSource: "config",
      isSecret: true,
      secretType: "masked",
      originFile: "/Users/test/.cursor/mcp.json",
    },
    {
      key: "AMAP_MAPS_API_KEY",
      valuePreview: "ama****key",
      valueRaw: "amap-secret-key",
      valueSource: "environment",
      isSecret: true,
      secretType: "masked",
      originFile: "/Users/test/.zshrc",
    },
  ],
  generatedAt: "2026-04-24T00:00:00.000Z",
};

describe("buildResourceGraph", () => {
  it("creates stable nodes and platform inventory edges", () => {
    const graph = buildResourceGraph(baseInput);

    expect(graph.platformId).toBe("cursor");
    expect(graph.generatedAt).toBe("2026-04-24T00:00:00.000Z");
    expect(graph.nodes.map((node) => node.id)).toContain("platform:cursor");
    expect(graph.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "plugin", name: "Plugin A" }),
        expect.objectContaining({ kind: "mcp", name: "amap" }),
        expect.objectContaining({ kind: "skill", name: "amap-search" }),
        expect.objectContaining({ kind: "secret", name: "AMAP_MAPS_API_KEY" }),
      ]),
    );
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: "platform:cursor",
          type: "contains",
          reason: "platform_inventory",
        }),
      ]),
    );
  });

  it("connects MCP ownership and migration closure edges", () => {
    const graph = buildResourceGraph(baseInput);
    const mcpNode = graph.nodes.find((node) => node.kind === "mcp" && node.name === "amap");
    const skillNode = graph.nodes.find((node) => node.kind === "skill" && node.name === "amap-search");

    expect(mcpNode).toBeDefined();
    expect(skillNode).toBeDefined();
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: mcpNode?.id,
          to: skillNode?.id,
          type: "owns",
          confidence: 1,
          reason: "explicit_owner_mcp",
        }),
        expect.objectContaining({
          from: mcpNode?.id,
          to: skillNode?.id,
          type: "migrates_with",
          reason: "explicit_owner_mcp",
        }),
      ]),
    );
  });

  it("connects plugin-contained child resources from path evidence", () => {
    const graph = buildResourceGraph(baseInput);
    const pluginNode = graph.nodes.find((node) => node.kind === "plugin");
    const pluginSkillNode = graph.nodes.find((node) => node.kind === "skill" && node.name === "plugin-tool");

    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: pluginNode?.id,
          to: pluginSkillNode?.id,
          type: "contains",
          confidence: 0.9,
          reason: "path_containment",
        }),
      ]),
    );
  });

  it("connects required and used config without leaking raw values", () => {
    const graph = buildResourceGraph(baseInput);
    const serialized = JSON.stringify(graph);
    const skillNode = graph.nodes.find((node) => node.kind === "skill" && node.name === "amap-search");
    const configNode = graph.nodes.find((node) => node.kind === "secret" && node.name === "AMAP_MAPS_API_KEY");

    expect(serialized).not.toContain("amap-secret-key");
    expect(serialized).not.toContain("https://mcp.example.com?key=secret");
    expect(configNode?.metadata).toMatchObject({
      valuePreview: "ama****key",
      valueSource: "environment",
      originFile: "/Users/test/.zshrc",
      isSecret: true,
    });
    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          from: skillNode?.id,
          to: configNode?.id,
          type: "requires_config",
          reason: "config_requirement",
        }),
        expect.objectContaining({
          from: skillNode?.id,
          to: configNode?.id,
          type: "uses_config",
          reason: "config_requirement",
        }),
      ]),
    );
  });

  it("marks duplicate resources and reports graph stats", () => {
    const graph = buildResourceGraph(baseInput);

    expect(graph.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "duplicates",
          reason: "duplicate_signature",
        }),
      ]),
    );
    expect(graph.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "duplicate_resource",
        }),
      ]),
    );
    expect(graph.stats).toMatchObject({
      platformCount: 1,
      pluginCount: 1,
      mcpCount: 1,
      skillCount: 3,
      configCount: 0,
      secretCount: 2,
    });
  });
});
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- resource-graph-builder
```

Expected:

```text
FAIL src/graph/resource-graph-builder.test.ts
Cannot find module './resource-graph-builder.js'
```

- [ ] **Step 3: Implement graph builder**

Create `packages/core/src/graph/resource-graph-builder.ts`:

```ts
import type {
  BuildResourceGraphInput,
  ConfigEntry,
  ExtensionItem,
  ResourceEdge,
  ResourceEdgeReason,
  ResourceEdgeType,
  ResourceGraph,
  ResourceGraphStats,
  ResourceGraphWarning,
  ResourceNode,
  ResourceNodeKind,
} from "../types.js";

const LOW_CONFIDENCE_THRESHOLD = 0.75;

interface MutableGraph {
  nodes: ResourceNode[];
  edges: ResourceEdge[];
  warnings: ResourceGraphWarning[];
}

function normalize(value: string | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function normalizePath(value: string | undefined) {
  return (value ?? "").replaceAll("\\", "/");
}

function encodeNodePart(value: string) {
  return encodeURIComponent(value);
}

function nodeId(kind: ResourceNodeKind, platformId: string, rawId: string) {
  return `${kind}:${platformId}:${encodeNodePart(rawId)}`;
}

function edgeId(type: ResourceEdgeType, from: string, to: string, reason: ResourceEdgeReason) {
  return `${type}:${from}->${to}:${reason}`;
}

function addEdge(
  graph: MutableGraph,
  input: Omit<ResourceEdge, "id">,
) {
  const edge: ResourceEdge = {
    ...input,
    id: edgeId(input.type, input.from, input.to, input.reason),
  };

  if (!graph.edges.some((candidate) => candidate.id === edge.id)) {
    graph.edges.push(edge);
  }
}

function itemToNode(platformId: string, item: ExtensionItem): ResourceNode {
  return {
    id: nodeId(item.kind, platformId, item.id),
    kind: item.kind,
    name: item.name,
    platformId,
    source: item.source,
    location: item.location,
    enabled: item.enabled,
    rawRef: item.rawConfigRef,
    description: item.description,
    configRequirements: item.configRequirements,
    metadata: {
      ownerMcp: item.ownerMcp ?? null,
      configHintCount: item.configHints?.length ?? 0,
    },
  };
}

function configToNode(platformId: string, entry: ConfigEntry): ResourceNode {
  return {
    id: nodeId(entry.isSecret ? "secret" : "config", platformId, `${entry.originFile}:${entry.key}`),
    kind: entry.isSecret ? "secret" : "config",
    name: entry.key,
    platformId,
    source: entry.valueSource,
    location: entry.originFile,
    enabled: true,
    metadata: {
      valuePreview: entry.valuePreview,
      valueSource: entry.valueSource,
      originFile: entry.originFile,
      isSecret: entry.isSecret,
      secretType: entry.secretType ?? null,
    },
  };
}

function getNodeByItem(nodesByItemId: Map<string, ResourceNode>, item: ExtensionItem) {
  return nodesByItemId.get(`${item.kind}:${item.id}`);
}

function buildInventoryEdges(
  graph: MutableGraph,
  platformNode: ResourceNode,
  childNodes: ResourceNode[],
) {
  for (const node of childNodes) {
    addEdge(graph, {
      from: platformNode.id,
      to: node.id,
      type: "contains",
      confidence: 1,
      reason: "platform_inventory",
      evidence: [`${node.kind}:${node.name}`],
    });
  }
}

function buildPluginEdges(
  graph: MutableGraph,
  platformId: string,
  plugins: ExtensionItem[],
  resources: ExtensionItem[],
  nodesByItemId: Map<string, ResourceNode>,
) {
  for (const plugin of plugins) {
    const pluginNode = getNodeByItem(nodesByItemId, plugin);

    if (!pluginNode) {
      continue;
    }

    const pluginLocation = normalizePath(plugin.location);
    const pluginDirectory = pluginLocation.split("/").slice(0, -1).join("/");
    const rawRef = normalize(plugin.rawConfigRef);

    for (const resource of resources) {
      if (resource.id === plugin.id) {
        continue;
      }

      const resourceNode = getNodeByItem(nodesByItemId, resource);
      const resourceLocation = normalizePath(resource.location);
      const resourceRef = normalize(resource.rawConfigRef);
      const pathMatches = pluginDirectory.length > 0 && resourceLocation.startsWith(`${pluginDirectory}/`);
      const refMatches = rawRef.length > 0 && resourceRef.startsWith(rawRef);

      if (!resourceNode || (!pathMatches && !refMatches)) {
        continue;
      }

      addEdge(graph, {
        from: pluginNode.id,
        to: resourceNode.id,
        type: "contains",
        confidence: pathMatches ? 0.9 : 0.85,
        reason: pathMatches ? "path_containment" : "raw_config_ref",
        evidence: pathMatches
          ? [`${resource.location} is inside ${pluginDirectory}`]
          : [`${resource.rawConfigRef ?? ""} starts with ${plugin.rawConfigRef ?? ""}`],
      });
    }
  }
}

function buildMcpSkillEdges(
  graph: MutableGraph,
  mcps: ExtensionItem[],
  skills: ExtensionItem[],
  nodesByItemId: Map<string, ResourceNode>,
) {
  const mcpByName = new Map(mcps.map((mcp) => [normalize(mcp.name), mcp]));

  for (const skill of skills) {
    if (!skill.ownerMcp) {
      continue;
    }

    const owner = mcpByName.get(normalize(skill.ownerMcp));
    const skillNode = getNodeByItem(nodesByItemId, skill);

    if (!owner || !skillNode) {
      graph.warnings.push({
        code: "unresolved_owner_mcp",
        message: `Skill '${skill.name}' declares owner MCP '${skill.ownerMcp}', but that MCP is not present in the current platform graph.`,
        nodeIds: skillNode ? [skillNode.id] : [],
      });
      continue;
    }

    const ownerNode = getNodeByItem(nodesByItemId, owner);

    if (!ownerNode) {
      continue;
    }

    addEdge(graph, {
      from: ownerNode.id,
      to: skillNode.id,
      type: "owns",
      confidence: 1,
      reason: "explicit_owner_mcp",
      evidence: [`ownerMcp=${skill.ownerMcp}`],
    });
    addEdge(graph, {
      from: ownerNode.id,
      to: skillNode.id,
      type: "migrates_with",
      confidence: 1,
      reason: "explicit_owner_mcp",
      evidence: [`ownerMcp=${skill.ownerMcp}`],
    });
  }
}

function buildConfigEdges(
  graph: MutableGraph,
  resources: ExtensionItem[],
  config: ConfigEntry[],
  nodesByItemId: Map<string, ResourceNode>,
  nodesByConfigKey: Map<string, ResourceNode>,
) {
  for (const resource of resources) {
    const resourceNode = getNodeByItem(nodesByItemId, resource);

    if (!resourceNode) {
      continue;
    }

    for (const requirement of resource.configRequirements ?? []) {
      const configNode = nodesByConfigKey.get(requirement.key);

      if (!configNode) {
        continue;
      }

      addEdge(graph, {
        from: resourceNode.id,
        to: configNode.id,
        type: "requires_config",
        confidence: 1,
        reason: "config_requirement",
        evidence: [`configRequirements includes ${requirement.key}`],
      });
      addEdge(graph, {
        from: resourceNode.id,
        to: configNode.id,
        type: "uses_config",
        confidence: 1,
        reason: "config_requirement",
        evidence: [`configured key ${requirement.key} exists`],
      });
    }

    for (const hint of resource.configHints ?? []) {
      const configNode = nodesByConfigKey.get(hint);

      if (!configNode) {
        continue;
      }

      addEdge(graph, {
        from: resourceNode.id,
        to: configNode.id,
        type: "uses_config",
        confidence: 0.85,
        reason: "config_hint",
        evidence: [`configHints includes ${hint}`],
      });
    }

    if (resource.rawConfigRef) {
      for (const entry of config) {
        if (!entry.key.startsWith(resource.rawConfigRef)) {
          continue;
        }

        const configNode = nodesByConfigKey.get(entry.key);

        if (!configNode) {
          continue;
        }

        addEdge(graph, {
          from: resourceNode.id,
          to: configNode.id,
          type: "uses_config",
          confidence: 1,
          reason: "raw_config_ref",
          evidence: [`${entry.key} starts with ${resource.rawConfigRef}`],
        });
      }
    }
  }
}

function buildDuplicateEdges(
  graph: MutableGraph,
  resources: ExtensionItem[],
  nodesByItemId: Map<string, ResourceNode>,
) {
  const bySignature = new Map<string, ExtensionItem[]>();

  for (const resource of resources) {
    const signature = `${resource.kind}:${normalize(resource.name)}`;
    bySignature.set(signature, [...(bySignature.get(signature) ?? []), resource]);
  }

  for (const duplicates of bySignature.values()) {
    if (duplicates.length < 2) {
      continue;
    }

    const nodeIds = duplicates
      .map((resource) => getNodeByItem(nodesByItemId, resource)?.id)
      .filter((id): id is string => Boolean(id));

    for (let index = 0; index < nodeIds.length - 1; index += 1) {
      addEdge(graph, {
        from: nodeIds[index],
        to: nodeIds[index + 1],
        type: "duplicates",
        confidence: 0.8,
        reason: "duplicate_signature",
        evidence: [`same kind/name signature: ${duplicates[index].kind}:${duplicates[index].name}`],
      });
    }

    graph.warnings.push({
      code: "duplicate_resource",
      message: `Multiple ${duplicates[0].kind} resources share the name '${duplicates[0].name}'.`,
      nodeIds,
    });
  }
}

function computeStats(
  nodes: ResourceNode[],
  edges: ResourceEdge[],
  warnings: ResourceGraphWarning[],
): ResourceGraphStats {
  return {
    platformCount: nodes.filter((node) => node.kind === "platform").length,
    pluginCount: nodes.filter((node) => node.kind === "plugin").length,
    mcpCount: nodes.filter((node) => node.kind === "mcp").length,
    skillCount: nodes.filter((node) => node.kind === "skill").length,
    configCount: nodes.filter((node) => node.kind === "config").length,
    secretCount: nodes.filter((node) => node.kind === "secret").length,
    unresolvedSkillCount: warnings.filter((warning) => warning.code === "unresolved_owner_mcp").length,
    lowConfidenceEdgeCount: edges.filter((edge) => edge.confidence < LOW_CONFIDENCE_THRESHOLD).length,
  };
}

export function buildResourceGraph(input: BuildResourceGraphInput): ResourceGraph {
  const graph: MutableGraph = {
    nodes: [],
    edges: [],
    warnings: [],
  };
  const platformId = input.platform.id;
  const platformNode: ResourceNode = {
    id: `platform:${platformId}`,
    kind: "platform",
    name: input.platform.name,
    platformId,
    source: "platform",
    status: input.platform.status,
    enabled: input.platform.status === "installed",
    metadata: {
      installEvidenceCount: input.platform.installEvidence.length,
      configLocationCount: input.platform.configLocations.length,
    },
  };
  const nodesByItemId = new Map<string, ResourceNode>();
  const nodesByConfigKey = new Map<string, ResourceNode>();
  const resourceItems = [...input.plugins, ...input.mcps, ...input.skills];

  graph.nodes.push(platformNode);

  for (const item of resourceItems) {
    const node = itemToNode(platformId, item);
    graph.nodes.push(node);
    nodesByItemId.set(`${item.kind}:${item.id}`, node);
  }

  for (const entry of input.config) {
    const node = configToNode(platformId, entry);
    graph.nodes.push(node);
    nodesByConfigKey.set(entry.key, node);

    if (entry.valueRaw) {
      graph.warnings.push({
        code: "secret_raw_value_removed",
        message: `Raw value for '${entry.key}' was excluded from the graph output.`,
        nodeIds: [node.id],
      });
    }
  }

  buildInventoryEdges(graph, platformNode, graph.nodes.filter((node) => node.id !== platformNode.id));
  buildPluginEdges(graph, platformId, input.plugins, [...input.mcps, ...input.skills], nodesByItemId);
  buildMcpSkillEdges(graph, input.mcps, input.skills, nodesByItemId);
  buildConfigEdges(graph, [...input.plugins, ...input.mcps, ...input.skills], input.config, nodesByItemId, nodesByConfigKey);
  buildDuplicateEdges(graph, resourceItems, nodesByItemId);

  return {
    platformId,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    nodes: graph.nodes,
    edges: graph.edges,
    warnings: graph.warnings,
    stats: computeStats(graph.nodes, graph.edges, graph.warnings),
  };
}
```

- [ ] **Step 4: Export graph builder**

Add to `packages/core/src/index.ts`:

```ts
export { buildResourceGraph } from "./graph/resource-graph-builder.js";
```

- [ ] **Step 5: Run graph builder tests**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- resource-graph-builder
```

Expected:

```text
Test Files  1 passed
Tests  5 passed
```

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/types.ts packages/core/src/index.ts packages/core/src/graph/resource-graph-builder.ts packages/core/src/graph/resource-graph-builder.test.ts
git commit -m "Build Resource Graph from platform resources"
```

---

### Task 3: Add PlatformManager Graph Orchestration

**Files:**

- Modify: `packages/core/src/platforms/platform-manager.ts`
- Modify: `packages/core/src/platforms/platform-manager.test.ts`

- [ ] **Step 1: Write failing PlatformManager tests**

Append to `packages/core/src/platforms/platform-manager.test.ts`:

```ts
  it("builds a resource graph by collecting platform resources once", async () => {
    const adapter: PlatformAdapter = {
      id: "cursor",
      detect: vi.fn().mockResolvedValue({
        id: "cursor",
        name: "Cursor",
        status: "installed",
        installEvidence: ["/Applications/Cursor.app"],
        configLocations: ["/Users/test/.cursor"],
        supportedCapabilities: ["skills", "mcps", "plugins", "config"],
      }),
      getOverview: vi.fn(),
      listItems: vi.fn().mockImplementation(async (kind) => {
        if (kind === "skill") {
          return [
            {
              id: "skill/amap-search",
              kind: "skill",
              name: "amap-search",
              ownerMcp: "amap",
              source: "filesystem",
              location: "/Users/test/.cursor/skills/amap-search/SKILL.md",
              enabled: true,
            },
          ];
        }

        if (kind === "mcp") {
          return [
            {
              id: "mcp/amap",
              kind: "mcp",
              name: "amap",
              source: "settings",
              location: "/Users/test/.cursor/mcp.json",
              enabled: true,
            },
          ];
        }

        return [];
      }),
      getConfig: vi.fn().mockResolvedValue([]),
      getResourceStats: vi.fn().mockResolvedValue({
        skills: { enabled: 1, discoverable: 1 },
        mcps: { enabled: 1, discoverable: 1 },
        plugins: { enabled: 0, discoverable: 0 },
      }),
      buildApplyPlan: vi.fn(),
      apply: vi.fn(),
      buildMigrationPlan: vi.fn(),
      migrate: vi.fn(),
    };
    const manager = new PlatformManager([adapter]);

    await expect(manager.getResourceGraph("cursor")).resolves.toMatchObject({
      platformId: "cursor",
      stats: {
        platformCount: 1,
        mcpCount: 1,
        skillCount: 1,
      },
    });
    expect(adapter.detect).toHaveBeenCalledTimes(1);
    expect(adapter.listItems).toHaveBeenCalledWith("skill");
    expect(adapter.listItems).toHaveBeenCalledWith("mcp");
    expect(adapter.listItems).toHaveBeenCalledWith("plugin");
    expect(adapter.getConfig).toHaveBeenCalledTimes(1);
    expect(adapter.getResourceStats).toHaveBeenCalledTimes(1);
  });

  it("throws the existing unknown platform error for resource graph requests", async () => {
    const manager = new PlatformManager([]);

    await expect(manager.getResourceGraph("missing")).rejects.toThrow("Unknown platform: missing");
  });
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- platform-manager
```

Expected:

```text
Property 'getResourceGraph' does not exist on type 'PlatformManager'
```

- [ ] **Step 3: Implement manager method**

Update `packages/core/src/platforms/platform-manager.ts`:

```ts
import type { PlatformAdapter } from "../contracts/platform-adapter.js";
import type { ExtensionItem, ExtensionKind, MigrationRequest } from "../types.js";
import { buildResourceGraph } from "../graph/resource-graph-builder.js";
```

Add this method after `getResourceStats(id: string)`:

```ts
  async getResourceGraph(id: string) {
    const adapter = this.getAdapter(id);
    const [platform, skills, mcps, plugins, config, stats] = await Promise.all([
      adapter.detect(),
      adapter.listItems("skill"),
      adapter.listItems("mcp"),
      adapter.listItems("plugin"),
      adapter.getConfig(),
      adapter.getResourceStats(),
    ]);

    return buildResourceGraph({
      platform,
      skills,
      mcps,
      plugins,
      config,
      stats,
    });
  }
```

- [ ] **Step 4: Run PlatformManager tests**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- platform-manager
```

Expected:

```text
Test Files  1 passed
Tests  4 passed
```

- [ ] **Step 5: Commit**

```bash
git add packages/core/src/platforms/platform-manager.ts packages/core/src/platforms/platform-manager.test.ts
git commit -m "Expose Resource Graph through PlatformManager"
```

---

### Task 4: Add Server Graph Route

**Files:**

- Modify: `packages/server/src/routes/platform-details.ts`
- Modify: `packages/server/src/routes/platform-details.test.ts`

- [ ] **Step 1: Add failing route tests**

Append to `packages/server/src/routes/platform-details.test.ts`:

```ts
describe("GET /platforms/:id/graph", () => {
  it("returns a graph for a known platform without raw secret values", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/graph",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      platformId: "test",
      stats: {
        platformCount: 1,
      },
    });
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
  });

  it("returns 404 for unknown platforms", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/missing/graph",
    });

    expect(response.statusCode).toBe(404);
  });
});
```

Update `TestDetailsAdapter.listItems()` in the same file so the graph is not empty:

```ts
  async listItems(kind: ExtensionKind): Promise<ExtensionItem[]> {
    if (kind === "skill") {
      return [
        {
          id: "skill/demo",
          kind: "skill",
          name: "demo",
          source: "filesystem",
          location: "/tmp/skills/demo/SKILL.md",
          enabled: true,
          configRequirements: [
            {
              key: "service.apiKey",
              category: "manual_required",
            },
          ],
        },
      ];
    }

    return [];
  }
```

- [ ] **Step 2: Run tests to verify failure**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- platform-details
```

Expected:

```text
expected 404 to be 200
```

- [ ] **Step 3: Add route implementation**

Add this route in `packages/server/src/routes/platform-details.ts` after the config reveal route and before stats:

```ts
  app.get("/platforms/:id/graph", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await platformManager.getResourceGraph(params.id);
    } catch (error) {
      if (isUnknownPlatformError(error)) {
        reply.code(404);

        return { message: error.message };
      }

      throw error;
    }
  });
```

- [ ] **Step 4: Run server route tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- platform-details
```

Expected:

```text
Test Files  1 passed
Tests  6 passed
```

- [ ] **Step 5: Commit**

```bash
git add packages/server/src/routes/platform-details.ts packages/server/src/routes/platform-details.test.ts
git commit -m "Serve Resource Graph from platform details route"
```

---

### Task 5: Add CLI Graph Command

**Files:**

- Modify: `packages/cli/src/index.ts`

- [ ] **Step 1: Add CLI help text**

Update `printHelp()` in `packages/cli/src/index.ts`:

```text
  pnpm cli graph --platform <id> [--json]
```

Add example:

```text
  pnpm cli graph --platform cursor --json
```

- [ ] **Step 2: Add graph command implementation**

Add this block after the `config-reveal` command and before `stats`:

```ts
  if (command === "graph") {
    const graph = await manager.getResourceGraph(platformId);

    if (outputJson) {
      printJson(graph);
      return;
    }

    console.table([
      {
        platform: graph.platformId,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        plugins: graph.stats.pluginCount,
        mcps: graph.stats.mcpCount,
        skills: graph.stats.skillCount,
        secrets: graph.stats.secretCount,
        warnings: graph.warnings.length,
      },
    ]);
    return;
  }
```

- [ ] **Step 3: Run CLI typecheck**

Run:

```bash
pnpm --filter @ai-platform-manager/cli typecheck
```

Expected:

```text
> @ai-platform-manager/cli@0.1.0 typecheck
> tsc -p tsconfig.json --noEmit
```

- [ ] **Step 4: Run CLI graph smoke command**

Run:

```bash
pnpm cli graph --platform cursor --json
```

Expected:

```text
{
  "platformId": "cursor",
  "generatedAt": "...",
  "nodes": [
```

Also verify no raw secret field is printed:

```bash
pnpm cli graph --platform cursor --json | rg "valueRaw"
```

Expected:

```text
no output
```

- [ ] **Step 5: Commit**

```bash
git add packages/cli/src/index.ts
git commit -m "Add CLI Resource Graph command"
```

---

### Task 6: Add Tauri and Web API Bridges

**Files:**

- Modify: `packages/desktop-tauri/src-tauri/src/main.rs`
- Modify: `packages/web/src/lib/api.ts`

- [ ] **Step 1: Add Tauri graph command**

In `packages/desktop-tauri/src-tauri/src/main.rs`, add after `get_resource_stats`:

```rust
#[tauri::command]
fn get_resource_graph(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["graph", "--platform", platform.as_str()])
}
```

Add it to `tauri::generate_handler!`:

```rust
            get_resource_graph,
```

- [ ] **Step 2: Add web API helper**

Update imports in `packages/web/src/lib/api.ts`:

```ts
  ResourceGraph,
```

Add this helper after `getResourceStats(id: string)`:

```ts
export async function getResourceGraph(id: string) {
  return invokeOrGetJson<ResourceGraph>(
    "get_resource_graph",
    {
      platform: id,
    },
    `/platforms/${id}/graph`,
  );
}
```

- [ ] **Step 3: Run web and Tauri checks**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
env PATH="$HOME/.cargo/bin:$PATH" cargo check
```

Run the Rust command from:

```bash
cd packages/desktop-tauri/src-tauri
```

Expected:

```text
@ai-platform-manager/web typecheck exits 0
Finished `dev` profile
```

- [ ] **Step 4: Commit**

```bash
git add packages/web/src/lib/api.ts packages/desktop-tauri/src-tauri/src/main.rs
git commit -m "Bridge Resource Graph to web and Tauri"
```

---

### Task 7: Document Resource Graph Usage

**Files:**

- Modify: `README.md`

- [ ] **Step 1: Add CLI graph command to README**

In the CLI section, add:

```bash
pnpm cli graph --platform cursor --json
```

- [ ] **Step 2: Add API note**

In implementation notes, add:

```md
- Resource Graph is exposed through `GET /platforms/:id/graph` and `pnpm cli graph --platform <id> --json`; graph output is relationship metadata only and must not include secret `valueRaw`.
```

- [ ] **Step 3: Run docs diff check**

Run:

```bash
git diff -- README.md
```

Expected:

```text
diff --git a/README.md b/README.md
```

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "Document Resource Graph API usage"
```

---

### Task 8: Full Verification

**Files:**

- Verify all files touched by Tasks 1-7.

- [ ] **Step 1: Run full TypeScript and test verification**

Run:

```bash
pnpm --filter @ai-platform-manager/core test
pnpm --filter @ai-platform-manager/adapters test
pnpm --filter @ai-platform-manager/server test
pnpm --filter @ai-platform-manager/server typecheck
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
pnpm --filter @ai-platform-manager/cli typecheck
pnpm --filter @ai-platform-manager/cli build
```

Expected:

```text
all commands exit 0
```

- [ ] **Step 2: Run Tauri verification**

Run:

```bash
cd packages/desktop-tauri/src-tauri
env PATH="$HOME/.cargo/bin:$PATH" cargo check
```

Expected:

```text
Finished `dev` profile
```

- [ ] **Step 3: Run secret safety scans**

Run:

```bash
pnpm cli graph --platform cursor --json | rg "valueRaw"
```

Expected:

```text
no output
```

Run:

```bash
rg -n "valueRaw" packages/core/src/graph packages/server/src/routes/platform-details.ts packages/web/src/lib/api.ts packages/cli/src/index.ts
```

Expected:

```text
only reveal/config sanitization, graph sanitization, CLI reveal, or tests contain valueRaw
```

- [ ] **Step 4: Run diff hygiene check**

Run:

```bash
git diff --check
git status --short --branch
```

Expected:

```text
git diff --check exits 0
branch is ahead only by intentional commits
```

- [ ] **Step 5: Final commit if verification changes files**

If verification produces a necessary source or documentation adjustment, commit it:

```bash
git add <changed-files>
git commit -m "Stabilize Resource Graph verification"
```

If verification changes no files, do not create an empty commit.

---

## Self-Review Notes

Spec coverage:

- Graph model types are covered by Task 1.
- Graph builder and relationship reasoning are covered by Task 2.
- PlatformManager orchestration is covered by Task 3.
- Server API is covered by Task 4.
- CLI output is covered by Task 5.
- Tauri and web client bridges are covered by Task 6.
- README documentation is covered by Task 7.
- Secret safety and full validation are covered by Task 8.

Scope check:

- This plan intentionally implements only Stage 1 from the design.
- UI replacement, migration wizard v2, and Config Doctor need separate plans after the graph API is stable.

Type consistency:

- `ResourceGraph`, `ResourceNode`, `ResourceEdge`, and `BuildResourceGraphInput` are defined before use.
- API command names are consistent: HTTP `GET /platforms/:id/graph`, CLI `graph`, Tauri `get_resource_graph`, web `getResourceGraph`.
