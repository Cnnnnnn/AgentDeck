# AI Config Governance Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a health-first AI configuration governance center that diagnoses platform resource issues, explains them through Resource Graph, suggests safe configuration fixes, and strengthens migration previews.

**Architecture:** Add a pure `HealthReport` builder in `packages/core` that consumes `PlatformDetailSnapshot` and `ResourceGraph`. Expose that report through server, CLI, Tauri, and web API surfaces, then render a new `体检中心` tab as the default platform entry point. Keep relationship facts in core/server; front-end components should display and navigate, not infer ownership.

**Tech Stack:** TypeScript, React, Vite, Fastify, Vitest, Rust/Tauri command bridge, existing AgentDeck adapters and Resource Graph contracts.

---

## File Structure

**Core model and builder**

- Create `packages/core/src/health/health-report-builder.ts`
  - Owns `buildHealthReport(input)` and diagnostic-rule helpers.
  - Must be pure: no file reads, no process env reads, no network calls.
- Create `packages/core/src/health/health-report-builder.test.ts`
  - Covers blocker/warning/suggestion/healthy generation and secret safety.
- Modify `packages/core/src/types.ts`
  - Adds `HealthReport`, `DiagnosticIssue`, `RemediationAction`, `ResourceRef`, `ConfigRef`, and related unions.
- Modify `packages/core/src/index.ts`
  - Exports new health types and `buildHealthReport`.
- Modify `packages/core/src/platforms/platform-manager.ts`
  - Adds `getPlatformHealth(id)` using existing snapshot + graph.
- Modify `packages/core/src/platforms/platform-manager.test.ts`
  - Verifies manager health orchestration and no `valueRaw`.

**Server / CLI / Tauri**

- Modify `packages/server/src/routes/platform-details.ts`
  - Adds `GET /platforms/:id/health`.
- Modify `packages/server/src/routes/platform-details.test.ts`
  - Tests successful health output, 404, and no raw secret leakage.
- Modify `packages/cli/src/index.ts`
  - Adds `health --platform <id> [--json]`.
- Modify `packages/cli/src/index.test.ts`
  - Tests JSON and table outputs.
- Modify `packages/desktop-tauri/src-tauri/src/main.rs`
  - Adds `get_platform_health`.

**Web data and UI**

- Modify `packages/web/src/lib/api.ts`
  - Adds `getPlatformHealth(id)`.
- Modify `packages/web/src/app.tsx`
  - Adds `health` view section, health state/cache, action handlers, graph focus state, and migration preselection support.
  - Keep large UI logic minimal; extract focused components where practical.
- Create `packages/web/src/components/health-center.tsx`
  - Renders health summary, grouped issues, and selected issue details.
- Create `packages/web/src/components/resource-graph-focus.tsx`
  - Renders Resource Graph focused adjacency view.
- Modify `packages/web/src/styles.css`
  - Adds health and graph layout styles.
- Keep current `packages/web/tests/api.test.ts` as the web smoke layer for this plan. DOM-level React tests are not introduced in this implementation plan; web behavior is verified with `typecheck`, `build`, and the manual browser checklist in Task 7.

**Docs**

- Modify `README.md`
  - Documents `pnpm cli health --platform cursor --json`.
  - Documents `体检中心` and `资源图谱` behavior.

---

## Task 0: Protect Current Baseline

**Files:**
- Inspect only: all modified files from `git status --short`
- No code changes

- [ ] **Step 1: Confirm current branch and uncommitted state**

Run:

```bash
rtk git branch --show-current
rtk git status --short
```

Expected:

```text
codex/resource-graph
```

The status may include existing uncommitted snapshot/packaging changes from prior work. Do not revert them.

- [ ] **Step 2: Confirm the health design spec exists**

Run:

```bash
test -f docs/superpowers/specs/2026-05-22-ai-config-governance-center-design.md
```

Expected: exit code `0`.

- [ ] **Step 3: Decide implementation baseline**

Use this rule:

```text
If snapshot-related code is already present in the working tree, build on it.
If snapshot-related code is absent, implement health using the current committed Resource Graph APIs and add snapshot integration later.
Never revert unrelated uncommitted files.
```

- [ ] **Step 4: Run a quick preflight**

Run:

```bash
pnpm --filter @ai-platform-manager/core typecheck
pnpm --filter @ai-platform-manager/server typecheck
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: all commands exit `0`. If one fails because of existing uncommitted work, fix that baseline before starting Task 1.

- [ ] **Step 5: Commit only if baseline fixes were needed**

If no files were changed in Task 0, do not commit.

If baseline fixes were required:

```bash
rtk git add <fixed-files>
rtk git commit -m "Stabilize AgentDeck baseline before governance work" \
  -m "Health governance work depends on a type-clean baseline, so this commit fixes only pre-existing type/build drift before adding new behavior." \
  -m "Confidence: high" \
  -m "Scope-risk: narrow" \
  -m "Tested: pnpm --filter @ai-platform-manager/core typecheck; pnpm --filter @ai-platform-manager/server typecheck; pnpm --filter @ai-platform-manager/web typecheck"
```

---

## Task 1: Add Core HealthReport Types and Builder

**Files:**
- Modify: `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/src/health/health-report-builder.ts`
- Create: `packages/core/src/health/health-report-builder.test.ts`

- [ ] **Step 1: Add failing tests for health report generation**

Create `packages/core/src/health/health-report-builder.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import type {
  PlatformDetailSnapshot,
  ResourceGraph,
} from "../types.js";
import { buildHealthReport } from "./health-report-builder.js";

const SNAPSHOT: PlatformDetailSnapshot = {
  platform: {
    id: "cursor",
    name: "Cursor",
    status: "installed",
    installEvidence: ["/Applications/Cursor.app"],
    configLocations: ["/tmp/cursor/settings.json"],
    supportedCapabilities: ["skills", "mcps", "plugins", "config"],
  },
  skills: [
    {
      id: "skill-missing-key",
      kind: "skill",
      name: "skill-missing-key",
      source: "filesystem",
      location: "/tmp/cursor/skills/skill-missing-key/SKILL.md",
      enabled: true,
      ownerMcp: "missing-mcp",
      configRequirements: [
        {
          key: "MISSING_API_KEY",
          category: "manual_required",
        },
      ],
    },
    {
      id: "skill-ready",
      kind: "skill",
      name: "skill-ready",
      source: "filesystem",
      location: "/tmp/cursor/skills/skill-ready/SKILL.md",
      enabled: true,
      ownerMcp: "ready-mcp",
      configRequirements: [
        {
          key: "READY_TOKEN",
          category: "manual_required",
        },
      ],
    },
  ],
  mcps: [
    {
      id: "ready-mcp",
      kind: "mcp",
      name: "ready-mcp",
      source: "settings",
      location: "/tmp/cursor/mcp.json",
      enabled: true,
      rawConfigRef: "mcpServers.ready-mcp",
    },
  ],
  plugins: [],
  config: [
    {
      key: "READY_TOKEN",
      valuePreview: "tok****123",
      valueRaw: "token-raw-should-not-leak",
      valueSource: "env",
      isSecret: true,
      secretType: "token",
      originFile: "/tmp/.env",
    },
    {
      key: "mcpServers.amap.url",
      valuePreview: "https://mcp.example.com?key=plain-secret",
      valueRaw: "https://mcp.example.com?key=plain-secret",
      valueSource: "config",
      isSecret: false,
      originFile: "/tmp/cursor/mcp.json",
    },
  ],
  stats: {
    skills: { enabled: 2, discoverable: 3 },
    mcps: { enabled: 1, discoverable: 1 },
    plugins: { enabled: 0, discoverable: 0 },
  },
  generatedAt: "2026-05-22T10:00:00.000Z",
};

const GRAPH: ResourceGraph = {
  platformId: "cursor",
  generatedAt: "2026-05-22T10:00:00.000Z",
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
      id: "mcp:cursor:ready-mcp",
      kind: "mcp",
      name: "ready-mcp",
      platformId: "cursor",
      source: "settings",
      enabled: true,
      location: "/tmp/cursor/mcp.json",
    },
    {
      id: "skill:cursor:skill-ready",
      kind: "skill",
      name: "skill-ready",
      platformId: "cursor",
      source: "filesystem",
      enabled: true,
      location: "/tmp/cursor/skills/skill-ready/SKILL.md",
    },
    {
      id: "skill:cursor:skill-missing-key",
      kind: "skill",
      name: "skill-missing-key",
      platformId: "cursor",
      source: "filesystem",
      enabled: true,
      location: "/tmp/cursor/skills/skill-missing-key/SKILL.md",
    },
  ],
  edges: [
    {
      id: "owns:mcp:cursor:ready-mcp:skill:cursor:skill-ready",
      from: "mcp:cursor:ready-mcp",
      to: "skill:cursor:skill-ready",
      type: "owns",
      confidence: 1,
      reason: "explicit_owner_mcp",
      evidence: ["ownerMcp=ready-mcp"],
    },
    {
      id: "owns:mcp:cursor:missing-mcp:skill:cursor:skill-missing-key",
      from: "mcp:cursor:missing-mcp",
      to: "skill:cursor:skill-missing-key",
      type: "owns",
      confidence: 0.45,
      reason: "name_heuristic",
      evidence: ["ownerMcp=missing-mcp"],
    },
  ],
  warnings: [
    {
      code: "unresolved_owner_mcp",
      message: "Unable to resolve owner MCP.",
      nodeIds: ["skill:cursor:skill-missing-key"],
    },
  ],
  stats: {
    platformCount: 1,
    pluginCount: 0,
    mcpCount: 1,
    skillCount: 2,
    configCount: 0,
    secretCount: 1,
    totalNodeCount: 4,
    totalEdgeCount: 2,
    totalWarningCount: 1,
    duplicateNodeCount: 1,
    duplicateEdgeCount: 0,
    duplicateGroupCount: 1,
    unresolvedSkillCount: 1,
    lowConfidenceEdgeCount: 1,
  },
};

describe("buildHealthReport", () => {
  it("creates blocker, warning, suggestion, and healthy diagnostics", () => {
    const report = buildHealthReport({
      snapshot: SNAPSHOT,
      graph: GRAPH,
    });

    expect(report.platformId).toBe("cursor");
    expect(report.summary.blockerCount).toBeGreaterThan(0);
    expect(report.summary.warningCount).toBeGreaterThan(0);
    expect(report.summary.suggestionCount).toBeGreaterThan(0);
    expect(report.summary.healthyCount).toBeGreaterThan(0);
    expect(report.summary.score).toBeLessThan(100);

    expect(report.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          category: "missing_required_config",
          severity: "blocker",
          title: expect.stringContaining("MISSING_API_KEY"),
        }),
        expect.objectContaining({
          category: "unresolved_owner",
          severity: "warning",
        }),
        expect.objectContaining({
          category: "healthy_dependency",
          severity: "healthy",
          title: expect.stringContaining("skill-ready"),
        }),
      ]),
    );
  });

  it("does not expose raw secret values", () => {
    const report = buildHealthReport({
      snapshot: SNAPSHOT,
      graph: GRAPH,
    });

    const serialized = JSON.stringify(report);

    expect(serialized).not.toContain("token-raw-should-not-leak");
    expect(serialized).not.toContain("valueRaw");
  });
});
```

- [ ] **Step 2: Run failing core test**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- health-report-builder
```

Expected: FAIL because `buildHealthReport` and health types do not exist.

- [ ] **Step 3: Add health types**

Modify `packages/core/src/types.ts` and add:

```ts
export type DiagnosticSeverity = "blocker" | "warning" | "suggestion" | "healthy";

export type DiagnosticCategory =
  | "missing_required_config"
  | "unresolved_owner"
  | "duplicate_resource"
  | "secret_exposure"
  | "migration_conflict"
  | "inactive_resource"
  | "healthy_dependency";

export interface ResourceRef {
  id: string;
  kind: ExtensionKind | "platform" | "config" | "secret" | "global_scope";
  name: string;
  location?: string;
}

export interface ConfigRef {
  key: string;
  originFile: string;
  isSecret: boolean;
  valuePreview: string;
}

export type RemediationActionType =
  | "view_resource"
  | "view_config"
  | "copy_env_snippet"
  | "open_migration_preview"
  | "open_graph_focus"
  | "reveal_secret";

export interface RemediationAction {
  type: RemediationActionType;
  label: string;
  resourceId?: string;
  configKey?: string;
  snippet?: string;
  graphNodeIds?: string[];
}

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  category: DiagnosticCategory;
  title: string;
  description: string;
  resourceRefs: ResourceRef[];
  configRefs: ConfigRef[];
  evidence: string[];
  actions: RemediationAction[];
}

export interface HealthReportSummary {
  score: number;
  blockerCount: number;
  warningCount: number;
  suggestionCount: number;
  healthyCount: number;
}

export interface HealthReport {
  platformId: string;
  generatedAt: string;
  summary: HealthReportSummary;
  issues: DiagnosticIssue[];
}
```

- [ ] **Step 4: Implement builder**

Create `packages/core/src/health/health-report-builder.ts`:

```ts
import type {
  ConfigEntry,
  DiagnosticIssue,
  HealthReport,
  PlatformDetailSnapshot,
  ResourceGraph,
  ResourceNode,
  SkillConfigRequirement,
} from "../types.js";

interface BuildHealthReportInput {
  snapshot: PlatformDetailSnapshot;
  graph: ResourceGraph;
}

function normalizeKey(value: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

function makeIssueId(category: DiagnosticIssue["category"], seed: string) {
  return `${category}:${encodeURIComponent(seed)}`;
}

function toConfigRef(entry: ConfigEntry) {
  return {
    key: entry.key,
    originFile: entry.originFile,
    isSecret: entry.isSecret,
    valuePreview: entry.valuePreview,
  };
}

function hasConfigForRequirement(
  requirement: SkillConfigRequirement,
  configByKey: Map<string, ConfigEntry[]>,
) {
  return (configByKey.get(normalizeKey(requirement.key)) ?? []).length > 0;
}

function getSkillNode(graph: ResourceGraph, skillId: string): ResourceNode | undefined {
  return graph.nodes.find(
    (node) => node.kind === "skill" && (node.rawRef === skillId || node.name === skillId || node.id.endsWith(encodeURIComponent(skillId))),
  );
}

function buildMissingRequiredConfigIssues(
  snapshot: PlatformDetailSnapshot,
  configByKey: Map<string, ConfigEntry[]>,
): DiagnosticIssue[] {
  const issues: DiagnosticIssue[] = [];

  for (const skill of snapshot.skills) {
    for (const requirement of skill.configRequirements ?? []) {
      if (requirement.category !== "manual_required") {
        continue;
      }

      if (hasConfigForRequirement(requirement, configByKey)) {
        continue;
      }

      issues.push({
        id: makeIssueId("missing_required_config", `${skill.id}:${requirement.key}`),
        severity: "blocker",
        category: "missing_required_config",
        title: `缺少必配配置 ${requirement.key}`,
        description: `${skill.name} 声明了手工必配配置，但当前平台配置和已识别环境变量中没有找到该 key。`,
        resourceRefs: [
          {
            id: skill.id,
            kind: "skill",
            name: skill.name,
            location: skill.location,
          },
        ],
        configRefs: [],
        evidence: [
          `skill=${skill.name}`,
          `required=${requirement.key}`,
          `category=${requirement.category}`,
        ],
        actions: [
          {
            type: "view_resource",
            label: "查看技能",
            resourceId: skill.id,
          },
          {
            type: "copy_env_snippet",
            label: "复制环境变量片段",
            configKey: requirement.key,
            snippet: `export ${requirement.key}="<填写实际值>"`,
          },
        ],
      });
    }
  }

  return issues;
}

function buildUnresolvedOwnerIssues(snapshot: PlatformDetailSnapshot, graph: ResourceGraph): DiagnosticIssue[] {
  const mcpNames = new Set(snapshot.mcps.map((mcp) => mcp.name.toLowerCase()));
  const issues: DiagnosticIssue[] = [];

  for (const skill of snapshot.skills) {
    if (!skill.ownerMcp || mcpNames.has(skill.ownerMcp.toLowerCase())) {
      continue;
    }

    const node = getSkillNode(graph, skill.id);

    issues.push({
      id: makeIssueId("unresolved_owner", `${skill.id}:${skill.ownerMcp}`),
      severity: "warning",
      category: "unresolved_owner",
      title: `${skill.name} 的 MCP 归属未接入`,
      description: `该技能声明或推断归属于 ${skill.ownerMcp}，但当前平台没有识别到对应 MCP。`,
      resourceRefs: [
        {
          id: skill.id,
          kind: "skill",
          name: skill.name,
          location: skill.location,
        },
      ],
      configRefs: [],
      evidence: [
        `ownerMcp=${skill.ownerMcp}`,
        node ? `graphNode=${node.id}` : "graphNode=not-found",
      ],
      actions: [
        {
          type: "view_resource",
          label: "查看技能",
          resourceId: skill.id,
        },
        {
          type: "open_graph_focus",
          label: "查看图谱解释",
          graphNodeIds: node ? [node.id] : [],
        },
      ],
    });
  }

  return issues;
}

function buildGraphWarningIssues(graph: ResourceGraph): DiagnosticIssue[] {
  const issues: DiagnosticIssue[] = [];

  if (graph.stats.duplicateGroupCount > 0) {
    issues.push({
      id: makeIssueId("duplicate_resource", graph.platformId),
      severity: "warning",
      category: "duplicate_resource",
      title: `发现 ${graph.stats.duplicateGroupCount} 组疑似重复资源`,
      description: "Resource Graph 检测到重复资源签名，可能来自平台本地、插件缓存或全局共享目录的重复安装。",
      resourceRefs: [],
      configRefs: [],
      evidence: [`duplicateGroupCount=${graph.stats.duplicateGroupCount}`],
      actions: [
        {
          type: "open_graph_focus",
          label: "查看重复资源图谱",
          graphNodeIds: graph.warnings
            .filter((warning) => warning.code === "duplicate_resource")
            .flatMap((warning) => warning.nodeIds),
        },
      ],
    });
  }

  if (graph.stats.lowConfidenceEdgeCount > 0 || graph.warnings.some((warning) => warning.code === "low_confidence_mapping")) {
    issues.push({
      id: makeIssueId("unresolved_owner", `${graph.platformId}:low-confidence`),
      severity: "warning",
      category: "unresolved_owner",
      title: "存在低置信度归属关系",
      description: "部分 Skill/MCP/插件关系来自名称或路径推断，建议通过图谱确认归属是否正确。",
      resourceRefs: [],
      configRefs: [],
      evidence: [`lowConfidenceEdgeCount=${graph.stats.lowConfidenceEdgeCount}`],
      actions: [
        {
          type: "open_graph_focus",
          label: "查看低置信度关系",
          graphNodeIds: graph.edges
            .filter((edge) => edge.confidence < 0.7)
            .flatMap((edge) => [edge.from, edge.to]),
        },
      ],
    });
  }

  return issues;
}

function buildSecretExposureIssues(snapshot: PlatformDetailSnapshot): DiagnosticIssue[] {
  return snapshot.config
    .filter((entry) => !entry.isSecret && /(?:api[_-]?key|token|secret|access[_-]?key)=/i.test(entry.valuePreview))
    .map((entry) => ({
      id: makeIssueId("secret_exposure", `${entry.originFile}:${entry.key}`),
      severity: "warning" as const,
      category: "secret_exposure" as const,
      title: `${entry.key} 可能包含明文敏感值`,
      description: "该配置项未被标记为 secret，但预览值看起来包含 token/api key/secret 查询参数。",
      resourceRefs: [],
      configRefs: [toConfigRef(entry)],
      evidence: [`key=${entry.key}`, `originFile=${entry.originFile}`],
      actions: [
        {
          type: "view_config" as const,
          label: "查看配置",
          configKey: entry.key,
        },
      ],
    }));
}

function buildSuggestionIssues(snapshot: PlatformDetailSnapshot): DiagnosticIssue[] {
  const issues: DiagnosticIssue[] = [];

  for (const mcp of snapshot.mcps) {
    const relatedSkillCount = snapshot.skills.filter(
      (skill) => skill.ownerMcp?.toLowerCase() === mcp.name.toLowerCase(),
    ).length;

    if (relatedSkillCount === 0) {
      continue;
    }

    issues.push({
      id: makeIssueId("migration_conflict", `${mcp.id}:closure`),
      severity: "suggestion",
      category: "migration_conflict",
      title: `${mcp.name} 迁移时可附带 ${relatedSkillCount} 个关联技能`,
      description: "该 MCP 与多个 Skill 存在归属关系，迁移前应查看依赖闭包和目标平台已有资源。",
      resourceRefs: [
        {
          id: mcp.id,
          kind: "mcp",
          name: mcp.name,
          location: mcp.location,
        },
      ],
      configRefs: [],
      evidence: [`relatedSkillCount=${relatedSkillCount}`],
      actions: [
        {
          type: "open_migration_preview",
          label: "打开迁移预览",
          resourceId: mcp.id,
        },
      ],
    });
  }

  return issues;
}

function buildHealthyIssues(
  snapshot: PlatformDetailSnapshot,
  configByKey: Map<string, ConfigEntry[]>,
): DiagnosticIssue[] {
  const issues: DiagnosticIssue[] = [];

  for (const skill of snapshot.skills) {
    const required = (skill.configRequirements ?? []).filter(
      (requirement) => requirement.category === "manual_required",
    );

    if (required.length === 0 || !required.every((requirement) => hasConfigForRequirement(requirement, configByKey))) {
      continue;
    }

    issues.push({
      id: makeIssueId("healthy_dependency", skill.id),
      severity: "healthy",
      category: "healthy_dependency",
      title: `${skill.name} 的必配项已识别`,
      description: "该技能声明的手工必配配置已经能在当前平台配置或环境变量扫描结果中找到。",
      resourceRefs: [
        {
          id: skill.id,
          kind: "skill",
          name: skill.name,
          location: skill.location,
        },
      ],
      configRefs: required.flatMap((requirement) =>
        (configByKey.get(normalizeKey(requirement.key)) ?? []).map(toConfigRef),
      ),
      evidence: required.map((requirement) => `configured=${requirement.key}`),
      actions: [
        {
          type: "view_resource",
          label: "查看技能",
          resourceId: skill.id,
        },
      ],
    });
  }

  return issues;
}

function computeScore(issues: DiagnosticIssue[]) {
  const score = issues.reduce((currentScore, issue) => {
    if (issue.severity === "blocker") {
      return currentScore - 20;
    }

    if (issue.severity === "warning") {
      return currentScore - 8;
    }

    if (issue.severity === "suggestion") {
      return currentScore - 2;
    }

    return currentScore;
  }, 100);

  return Math.max(0, score);
}

export function buildHealthReport({ snapshot, graph }: BuildHealthReportInput): HealthReport {
  const configByKey = new Map<string, ConfigEntry[]>();

  for (const entry of snapshot.config) {
    const key = normalizeKey(entry.key);
    const entries = configByKey.get(key) ?? [];
    entries.push(entry);
    configByKey.set(key, entries);
  }

  const issues = [
    ...buildMissingRequiredConfigIssues(snapshot, configByKey),
    ...buildUnresolvedOwnerIssues(snapshot, graph),
    ...buildGraphWarningIssues(graph),
    ...buildSecretExposureIssues(snapshot),
    ...buildSuggestionIssues(snapshot),
    ...buildHealthyIssues(snapshot, configByKey),
  ];

  return {
    platformId: snapshot.platform.id,
    generatedAt: new Date().toISOString(),
    summary: {
      score: computeScore(issues),
      blockerCount: issues.filter((issue) => issue.severity === "blocker").length,
      warningCount: issues.filter((issue) => issue.severity === "warning").length,
      suggestionCount: issues.filter((issue) => issue.severity === "suggestion").length,
      healthyCount: issues.filter((issue) => issue.severity === "healthy").length,
    },
    issues,
  };
}
```

- [ ] **Step 5: Export health builder and types**

Modify `packages/core/src/index.ts`:

```ts
export { buildHealthReport } from "./health/health-report-builder.js";
export type {
  ConfigRef,
  DiagnosticCategory,
  DiagnosticIssue,
  DiagnosticSeverity,
  HealthReport,
  HealthReportSummary,
  RemediationAction,
  RemediationActionType,
  ResourceRef,
} from "./types.js";
```

If `index.ts` already has one large type export block, add these names to that existing block instead of adding a duplicate export block.

- [ ] **Step 6: Run core tests**

Run:

```bash
pnpm --filter @ai-platform-manager/core test
```

Expected: PASS.

- [ ] **Step 7: Commit Task 1**

```bash
rtk git add packages/core/src/types.ts packages/core/src/index.ts packages/core/src/health/health-report-builder.ts packages/core/src/health/health-report-builder.test.ts
rtk git commit -m "Add health report diagnostics model" \
  -m "The governance center needs a backend-owned diagnostic model before UI work, so this adds a pure HealthReport builder over snapshot and Resource Graph inputs." \
  -m "Constraint: Health reports must not expose valueRaw or read from local files directly" \
  -m "Rejected: Compute diagnostics in React | would duplicate ownership and config heuristics in the UI" \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/core test"
```

---

## Task 2: Expose HealthReport Through Manager, Server, CLI, and Tauri

**Files:**
- Modify: `packages/core/src/platforms/platform-manager.ts`
- Modify: `packages/core/src/platforms/platform-manager.test.ts`
- Modify: `packages/server/src/routes/platform-details.ts`
- Modify: `packages/server/src/routes/platform-details.test.ts`
- Modify: `packages/cli/src/index.ts`
- Modify: `packages/cli/src/index.test.ts`
- Modify: `packages/desktop-tauri/src-tauri/src/main.rs`

- [ ] **Step 1: Add failing PlatformManager test**

Append to `packages/core/src/platforms/platform-manager.test.ts`:

```ts
it("builds platform health from snapshot and graph without raw secrets", async () => {
  const adapter = createResourceAdapter();
  const manager = new PlatformManager([adapter]);

  const health = await manager.getPlatformHealth("cursor");

  expect(health.platformId).toBe("cursor");
  expect(health.summary).toEqual(
    expect.objectContaining({
      score: expect.any(Number),
      blockerCount: expect.any(Number),
      warningCount: expect.any(Number),
      suggestionCount: expect.any(Number),
      healthyCount: expect.any(Number),
    }),
  );
  expect(JSON.stringify(health)).not.toContain("sk-real-secret-1234");
  expect(JSON.stringify(health)).not.toContain("valueRaw");
});
```

- [ ] **Step 2: Run failing manager test**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- platform-manager
```

Expected: FAIL because `getPlatformHealth` does not exist.

- [ ] **Step 3: Implement manager method**

Modify `packages/core/src/platforms/platform-manager.ts`:

```ts
import { buildHealthReport } from "../health/health-report-builder.js";
import type {
  ExtensionItem,
  ExtensionKind,
  HealthReport,
  MigrationRequest,
  PlatformDetailSnapshot,
  ResourceGraph,
} from "../types.js";
```

Add method:

```ts
async getPlatformHealth(id: string): Promise<HealthReport> {
  const [snapshot, graph] = await Promise.all([
    this.getPlatformSnapshot(id),
    this.getResourceGraph(id),
  ]);

  return buildHealthReport({
    snapshot,
    graph,
  });
}
```

- [ ] **Step 4: Add server route test**

Append to `packages/server/src/routes/platform-details.test.ts`:

```ts
describe("GET /platforms/:id/health", () => {
  it("returns sanitized health report", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      platformId: "test",
      generatedAt: expect.any(String),
      summary: expect.objectContaining({
        score: expect.any(Number),
      }),
      issues: expect.any(Array),
    });
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
    expect(JSON.stringify(response.json())).not.toContain("valueRaw");
  });

  it("returns 404 for unknown platform health", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/unknown/health",
    });

    expect(response.statusCode).toBe(404);
  });
});
```

- [ ] **Step 5: Implement server route**

Modify `packages/server/src/routes/platform-details.ts` after snapshot route:

```ts
app.get("/platforms/:id/health", async (request, reply) => {
  const params = request.params as { id: string };

  try {
    return await platformManager.getPlatformHealth(params.id);
  } catch (error) {
    if (isUnknownPlatformError(error)) {
      reply.code(404);

      return { message: error.message };
    }

    throw error;
  }
});
```

- [ ] **Step 6: Add CLI test**

In `packages/cli/src/index.test.ts`, extend `TestManager`:

```ts
getPlatformHealth: ReturnType<typeof vi.fn>;
```

Add to `createManager()`:

```ts
getPlatformHealth: vi.fn().mockResolvedValue({
  platformId: "cursor",
  generatedAt: "2026-05-22T10:00:00.000Z",
  summary: {
    score: 80,
    blockerCount: 1,
    warningCount: 0,
    suggestionCount: 0,
    healthyCount: 1,
  },
  issues: [
    {
      id: "missing_required_config:MISSING_API_KEY",
      severity: "blocker",
      category: "missing_required_config",
      title: "缺少必配配置 MISSING_API_KEY",
      description: "demo",
      resourceRefs: [],
      configRefs: [],
      evidence: ["required=MISSING_API_KEY"],
      actions: [],
    },
  ],
}),
```

Append test:

```ts
describe("runCli health command", () => {
  it("prints health report json", async () => {
    const manager = createManager();
    const output = createOutput();

    await runCli(["health", "--platform", "cursor", "--json"], {
      manager,
      stdout: output.stdout,
    });

    expect(manager.getPlatformHealth).toHaveBeenCalledWith("cursor");
    expect(JSON.parse(output.logs[0] ?? "")).toMatchObject({
      platformId: "cursor",
      summary: {
        score: 80,
      },
    });
  });
});
```

- [ ] **Step 7: Implement CLI command**

Modify `packages/cli/src/index.ts`:

Add `getPlatformHealth` to `CliManager` pick.

Add help text:

```text
pnpm cli health --platform <id> [--json]
```

Add command handler before final unknown command:

```ts
if (command === "health") {
  const health = await manager.getPlatformHealth(platformId);

  if (outputJson) {
    printJson(health, stdout);
    return;
  }

  stdout.table([
    {
      platform: health.platformId,
      score: health.summary.score,
      blockers: health.summary.blockerCount,
      warnings: health.summary.warningCount,
      suggestions: health.summary.suggestionCount,
      healthy: health.summary.healthyCount,
    },
  ]);
  return;
}
```

- [ ] **Step 8: Add Tauri command**

Modify `packages/desktop-tauri/src-tauri/src/main.rs`:

```rust
#[tauri::command]
fn get_platform_health(app: AppHandle, platform: String) -> Result<Value, String> {
    run_cli_json(&app, &["health", "--platform", platform.as_str()])
}
```

Add `get_platform_health` to `tauri::generate_handler!`.

- [ ] **Step 9: Run route, CLI, Rust checks**

Run:

```bash
pnpm --filter @ai-platform-manager/core test
pnpm --filter @ai-platform-manager/server test
pnpm --filter @ai-platform-manager/cli test
rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
```

Expected: all commands PASS.

- [ ] **Step 10: Commit Task 2**

```bash
rtk git add packages/core/src/platforms/platform-manager.ts packages/core/src/platforms/platform-manager.test.ts packages/server/src/routes/platform-details.ts packages/server/src/routes/platform-details.test.ts packages/cli/src/index.ts packages/cli/src/index.test.ts packages/desktop-tauri/src-tauri/src/main.rs
rtk git commit -m "Expose platform health across AgentDeck surfaces" \
  -m "The health center needs the same contract across web, CLI, HTTP, and Tauri, so this wires HealthReport through the existing PlatformManager boundary." \
  -m "Constraint: Health output must remain sanitized and compatible with local desktop IPC" \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/core test; pnpm --filter @ai-platform-manager/server test; pnpm --filter @ai-platform-manager/cli test; rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml"
```

---

## Task 3: Add Web Health Data Loading and Default Section

**Files:**
- Modify: `packages/web/src/lib/api.ts`
- Modify: `packages/web/src/app.tsx`

- [ ] **Step 1: Add health API client**

Modify `packages/web/src/lib/api.ts`:

```ts
import type {
  HealthReport,
} from "@ai-platform-manager/core";
```

If a grouped type import already exists, add `HealthReport` to it.

Add:

```ts
export async function getPlatformHealth(id: string) {
  return invokeOrGetJson<HealthReport>(
    "get_platform_health",
    {
      platform: id,
    },
    `/platforms/${id}/health`,
  );
}
```

- [ ] **Step 2: Add app state and default section**

Modify `packages/web/src/app.tsx`:

```ts
import type {
  HealthReport,
} from "@ai-platform-manager/core";
```

Add `"health"` to `ViewSection`:

```ts
type ViewSection = "health" | "plugins" | "mcps" | "skills" | "settings" | "secrets" | "migration" | "graph";
```

Change initial section:

```ts
const [currentSection, setCurrentSection] = useState<ViewSection>("health");
```

Add state:

```ts
const [healthReport, setHealthReport] = useState<HealthReport | null>(null);
const [healthLoading, setHealthLoading] = useState(false);
const [healthError, setHealthError] = useState<string | null>(null);
const healthCacheRef = useRef(new Map<string, { report: HealthReport; cachedAt: number }>());
```

- [ ] **Step 3: Reset health state with platform details**

In `resetDetailsState`, add:

```ts
setHealthReport(null);
setHealthError(null);
setHealthLoading(false);
```

- [ ] **Step 4: Add health loader**

Import API:

```ts
import {
  getPlatformHealth,
} from "./lib/api";
```

If the import block already exists, add `getPlatformHealth`.

Add helper in `App()`:

```ts
const getFreshHealthReport = (platformId: string) => {
  const cached = healthCacheRef.current.get(platformId);

  if (!cached) {
    return null;
  }

  return Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS ? cached.report : null;
};
```

Add effect:

```ts
useEffect(() => {
  if (!selectedPlatformId || currentSection !== "health") {
    return;
  }

  const cached = getFreshHealthReport(selectedPlatformId);
  if (cached) {
    setHealthReport(cached);
    setHealthError(null);
    setHealthLoading(false);
    return;
  }

  let cancelled = false;
  const platformId = selectedPlatformId;

  async function loadHealth() {
    try {
      setHealthLoading(true);
      setHealthError(null);
      const nextReport = await getPlatformHealth(platformId);

      if (cancelled) {
        return;
      }

      healthCacheRef.current.set(platformId, {
        report: nextReport,
        cachedAt: Date.now(),
      });
      setHealthReport(nextReport);
    } catch (error) {
      if (cancelled) {
        return;
      }

      setHealthReport(null);
      setHealthError(error instanceof Error ? error.message : "体检报告加载失败。");
    } finally {
      if (!cancelled) {
        setHealthLoading(false);
      }
    }
  }

  void loadHealth();

  return () => {
    cancelled = true;
  };
}, [currentSection, selectedPlatformId]);
```

- [ ] **Step 5: Add section item**

In `sectionItems` construction, insert `health` first when selected platform exists:

```ts
sections.push({
  id: "health",
  label: "体检中心",
  meta: healthReport
    ? `${healthReport.summary.blockerCount} 阻塞 / ${healthReport.summary.warningCount} 风险`
    : "配置健康度",
});
```

Add `healthReport` to the dependency list.

- [ ] **Step 6: Run web typecheck**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: PASS.

- [ ] **Step 7: Commit Task 3**

```bash
rtk git add packages/web/src/lib/api.ts packages/web/src/app.tsx
rtk git commit -m "Load platform health reports in the web app" \
  -m "The health center should be the default platform entry point, so the web layer now loads and caches HealthReport data separately from resource snapshots." \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck"
```

---

## Task 4: Build Health Center UI

**Files:**
- Create: `packages/web/src/components/health-center.tsx`
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Create HealthCenter component**

Create `packages/web/src/components/health-center.tsx`:

```tsx
import type {
  DiagnosticIssue,
  DiagnosticSeverity,
  HealthReport,
  RemediationAction,
} from "@ai-platform-manager/core";

interface HealthCenterProps {
  report: HealthReport | null;
  loading: boolean;
  error: string | null;
  selectedIssueId: string | null;
  onSelectIssue: (issueId: string) => void;
  onAction: (issue: DiagnosticIssue, action: RemediationAction) => void;
}

const SEVERITY_LABEL: Record<DiagnosticSeverity, string> = {
  blocker: "阻塞问题",
  warning: "风险问题",
  suggestion: "优化建议",
  healthy: "健康项",
};

const SEVERITY_CLASS: Record<DiagnosticSeverity, string> = {
  blocker: "status-failed",
  warning: "status-secret",
  suggestion: "status-plain",
  healthy: "status-success",
};

const SEVERITY_ORDER: DiagnosticSeverity[] = ["blocker", "warning", "suggestion", "healthy"];

function getIssuesBySeverity(report: HealthReport, severity: DiagnosticSeverity) {
  return report.issues.filter((issue) => issue.severity === severity);
}

export function HealthCenter({
  report,
  loading,
  error,
  selectedIssueId,
  onSelectIssue,
  onAction,
}: HealthCenterProps) {
  if (loading) {
    return (
      <section className="content-card">
        <h2 className="card-title">体检中心</h2>
        <p className="muted">正在生成体检报告...</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="content-card">
        <h2 className="card-title">体检中心</h2>
        <p className="error">{error}</p>
      </section>
    );
  }

  if (!report) {
    return (
      <section className="content-card empty-card">
        <h2>暂无体检报告</h2>
        <p>当前平台还没有生成体检报告。</p>
      </section>
    );
  }

  const selectedIssue =
    report.issues.find((issue) => issue.id === selectedIssueId) ?? report.issues[0] ?? null;

  return (
    <section className="content-card health-center">
      <div className="card-header">
        <div>
          <h2 className="card-title">体检中心</h2>
          <p className="card-subtitle">按阻塞、风险、建议和健康项检查当前平台配置。</p>
        </div>
        <div className="health-score">
          <span>健康分</span>
          <strong>{report.summary.score}</strong>
        </div>
      </div>

      <div className="health-summary-grid">
        <div className="health-summary-chip">
          <span>阻塞</span>
          <strong>{report.summary.blockerCount}</strong>
        </div>
        <div className="health-summary-chip">
          <span>风险</span>
          <strong>{report.summary.warningCount}</strong>
        </div>
        <div className="health-summary-chip">
          <span>建议</span>
          <strong>{report.summary.suggestionCount}</strong>
        </div>
        <div className="health-summary-chip">
          <span>健康</span>
          <strong>{report.summary.healthyCount}</strong>
        </div>
      </div>

      <div className="health-layout">
        <div className="health-issue-list">
          {SEVERITY_ORDER.map((severity) => {
            const issues = getIssuesBySeverity(report, severity);

            return (
              <section key={severity} className="health-issue-group">
                <div className="group-heading">
                  <strong>{SEVERITY_LABEL[severity]}</strong>
                  <span className={`status-pill ${SEVERITY_CLASS[severity]}`}>{issues.length}</span>
                </div>
                {issues.length === 0 ? (
                  <p className="muted">暂无</p>
                ) : (
                  issues.map((issue) => (
                    <button
                      key={issue.id}
                      type="button"
                      className={
                        selectedIssue?.id === issue.id
                          ? "health-issue-card health-issue-card-active"
                          : "health-issue-card"
                      }
                      onClick={() => onSelectIssue(issue.id)}
                    >
                      <span className={`status-pill ${SEVERITY_CLASS[issue.severity]}`}>
                        {SEVERITY_LABEL[issue.severity]}
                      </span>
                      <strong>{issue.title}</strong>
                      <span>{issue.description}</span>
                    </button>
                  ))
                )}
              </section>
            );
          })}
        </div>

        <aside className="health-detail-panel">
          {selectedIssue ? (
            <>
              <div className="group-heading">
                <strong>{selectedIssue.title}</strong>
                <span className={`status-pill ${SEVERITY_CLASS[selectedIssue.severity]}`}>
                  {SEVERITY_LABEL[selectedIssue.severity]}
                </span>
              </div>
              <p className="detail-meta">{selectedIssue.description}</p>

              <div className="detail-list">
                <div className="detail-item">
                  <span className="detail-key">证据</span>
                  <span className="detail-value">{selectedIssue.evidence.join(" / ") || "无"}</span>
                </div>
                <div className="detail-item">
                  <span className="detail-key">资源</span>
                  <span className="detail-value">
                    {selectedIssue.resourceRefs.map((item) => item.name).join(" / ") || "无"}
                  </span>
                </div>
                <div className="detail-item">
                  <span className="detail-key">配置</span>
                  <span className="detail-value">
                    {selectedIssue.configRefs.map((item) => item.key).join(" / ") || "无"}
                  </span>
                </div>
              </div>

              <div className="health-actions">
                {selectedIssue.actions.map((action) => (
                  <button
                    key={`${action.type}:${action.label}:${action.resourceId ?? action.configKey ?? ""}`}
                    type="button"
                    className="ghost-action-btn"
                    onClick={() => onAction(selectedIssue, action)}
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <p className="muted">请选择一条诊断项查看详情。</p>
          )}
        </aside>
      </div>
    </section>
  );
}
```

- [ ] **Step 2: Wire component into App**

Modify `packages/web/src/app.tsx`:

```ts
import { HealthCenter } from "./components/health-center";
```

Add state:

```ts
const [selectedHealthIssueId, setSelectedHealthIssueId] = useState<string | null>(null);
const [focusedGraphNodeIds, setFocusedGraphNodeIds] = useState<string[]>([]);
```

Reset selected issue when report changes:

```ts
useEffect(() => {
  setSelectedHealthIssueId((current) =>
    current && healthReport?.issues.some((issue) => issue.id === current)
      ? current
      : healthReport?.issues[0]?.id ?? null,
  );
}, [healthReport]);
```

Add action handler:

```ts
const handleHealthAction = async (
  issue: DiagnosticIssue,
  action: RemediationAction,
) => {
  if (action.type === "view_resource" && action.resourceId) {
    setSelectedResourceId(action.resourceId);
    const resource = [...skills, ...mcps, ...plugins].find((item) => item.id === action.resourceId);
    setCurrentSection(resource?.kind === "mcp" ? "mcps" : resource?.kind === "plugin" ? "plugins" : "skills");
    return;
  }

  if (action.type === "view_config") {
    setCurrentSection("settings");
    return;
  }

  if (action.type === "open_graph_focus") {
    setFocusedGraphNodeIds(action.graphNodeIds ?? []);
    setCurrentSection("graph");
    return;
  }

  if (action.type === "open_migration_preview" && action.resourceId) {
    const resource = [...skills, ...mcps, ...plugins].find((item) => item.id === action.resourceId);
    if (resource) {
      setMigrationKind(resource.kind);
      setMigrationItemIds([resource.id]);
      setCurrentSection("migration");
    }
    return;
  }

  if (action.type === "copy_env_snippet" && action.snippet) {
    await copyTextToClipboard(action.snippet);
    showToast("success", "配置片段已复制");
  }
};
```

Import types:

```ts
import type {
  DiagnosticIssue,
  RemediationAction,
} from "@ai-platform-manager/core";
```

Render in content area:

```tsx
{currentSection === "health" ? (
  <HealthCenter
    report={healthReport}
    loading={healthLoading}
    error={healthError}
    selectedIssueId={selectedHealthIssueId}
    onSelectIssue={setSelectedHealthIssueId}
    onAction={(issue, action) => void handleHealthAction(issue, action)}
  />
) : null}
```

- [ ] **Step 3: Add styles**

Append to `packages/web/src/styles.css`:

```css
.health-center {
  min-width: 0;
}

.health-score {
  min-width: 82px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 8px 12px;
  background: rgba(255, 255, 255, 0.76);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.health-score span,
.health-summary-chip span {
  color: var(--text-secondary);
  font-size: 11px;
}

.health-score strong {
  font-size: 24px;
  line-height: 1;
}

.health-summary-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 14px;
}

.health-summary-chip {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
  background: rgba(248, 252, 255, 0.82);
}

.health-summary-chip strong {
  display: block;
  margin-top: 2px;
  font-size: 20px;
}

.health-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 320px;
  gap: 14px;
  align-items: start;
}

.health-issue-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.health-issue-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.health-issue-card {
  width: 100%;
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--text-primary);
  padding: 10px 12px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 6px 10px;
  text-align: left;
  cursor: pointer;
}

.health-issue-card strong {
  align-self: center;
}

.health-issue-card span:last-child {
  grid-column: 1 / -1;
  color: var(--text-secondary);
  font-size: 12px;
}

.health-issue-card-active {
  border-color: rgba(21, 112, 239, 0.34);
  background: rgba(219, 234, 254, 0.56);
}

.health-detail-panel {
  position: sticky;
  top: 16px;
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  padding: 14px;
  background: rgba(250, 253, 255, 0.9);
}

.health-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

@media (max-width: 1200px) {
  .health-layout {
    grid-template-columns: 1fr;
  }

  .health-detail-panel {
    position: static;
  }
}

@media (max-width: 760px) {
  .health-summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
```

- [ ] **Step 4: Run web verification**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
```

Expected: both PASS.

- [ ] **Step 5: Commit Task 4**

```bash
rtk git add packages/web/src/components/health-center.tsx packages/web/src/app.tsx packages/web/src/styles.css
rtk git commit -m "Add health center UI" \
  -m "The governance workflow needs a default diagnostic entry point, so this adds a health report page with grouped issues, details, and remediation actions." \
  -m "Constraint: Actions navigate or copy safe snippets only; secret reveal remains on the protected config path" \
  -m "Confidence: medium" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck; pnpm --filter @ai-platform-manager/web build"
```

---

## Task 5: Add Resource Graph Focus View

**Files:**
- Create: `packages/web/src/components/resource-graph-focus.tsx`
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add graph API state if missing**

If `packages/web/src/app.tsx` does not already load `ResourceGraph`, import and add:

```ts
import type { ResourceGraph } from "@ai-platform-manager/core";
import { getResourceGraph } from "./lib/api";
```

Add state:

```ts
const [resourceGraph, setResourceGraph] = useState<ResourceGraph | null>(null);
const [graphLoading, setGraphLoading] = useState(false);
const [graphError, setGraphError] = useState<string | null>(null);
const graphCacheRef = useRef(new Map<string, { graph: ResourceGraph; cachedAt: number }>());
```

Add effect:

```ts
useEffect(() => {
  if (!selectedPlatformId || currentSection !== "graph") {
    return;
  }

  const cached = graphCacheRef.current.get(selectedPlatformId);
  if (cached && Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS) {
    setResourceGraph(cached.graph);
    setGraphError(null);
    setGraphLoading(false);
    return;
  }

  let cancelled = false;
  const platformId = selectedPlatformId;

  async function loadGraph() {
    try {
      setGraphLoading(true);
      setGraphError(null);
      const nextGraph = await getResourceGraph(platformId);

      if (cancelled) {
        return;
      }

      graphCacheRef.current.set(platformId, {
        graph: nextGraph,
        cachedAt: Date.now(),
      });
      setResourceGraph(nextGraph);
    } catch (error) {
      if (cancelled) {
        return;
      }

      setGraphError(error instanceof Error ? error.message : "资源图谱加载失败。");
      setResourceGraph(null);
    } finally {
      if (!cancelled) {
        setGraphLoading(false);
      }
    }
  }

  void loadGraph();

  return () => {
    cancelled = true;
  };
}, [currentSection, selectedPlatformId]);
```

- [ ] **Step 2: Create focus component**

Create `packages/web/src/components/resource-graph-focus.tsx`:

```tsx
import type {
  ResourceEdge,
  ResourceGraph,
  ResourceNode,
} from "@ai-platform-manager/core";

interface ResourceGraphFocusProps {
  graph: ResourceGraph | null;
  loading: boolean;
  error: string | null;
  focusedNodeIds: string[];
  onFocusNodeIdsChange: (nodeIds: string[]) => void;
}

function getNodeLabel(node: ResourceNode) {
  return `${node.kind} · ${node.name}`;
}

function getFocusedNodes(graph: ResourceGraph, focusedNodeIds: string[]) {
  if (focusedNodeIds.length === 0) {
    return graph.nodes.slice(0, 12);
  }

  const ids = new Set(focusedNodeIds);
  return graph.nodes.filter((node) => ids.has(node.id));
}

function getAdjacentEdges(graph: ResourceGraph, nodeIds: string[]) {
  if (nodeIds.length === 0) {
    return graph.edges.slice(0, 24);
  }

  const ids = new Set(nodeIds);
  return graph.edges.filter((edge) => ids.has(edge.from) || ids.has(edge.to));
}

function findNode(graph: ResourceGraph, nodeId: string) {
  return graph.nodes.find((node) => node.id === nodeId);
}

function renderEdge(graph: ResourceGraph, edge: ResourceEdge) {
  const from = findNode(graph, edge.from);
  const to = findNode(graph, edge.to);

  return (
    <div key={edge.id} className="graph-edge-row">
      <strong>{from ? getNodeLabel(from) : edge.from}</strong>
      <span>{edge.type}</span>
      <strong>{to ? getNodeLabel(to) : edge.to}</strong>
      <span className={edge.confidence < 0.7 ? "status-pill status-secret" : "status-pill status-success"}>
        {Math.round(edge.confidence * 100)}%
      </span>
      <small>{edge.reason}</small>
    </div>
  );
}

export function ResourceGraphFocus({
  graph,
  loading,
  error,
  focusedNodeIds,
  onFocusNodeIdsChange,
}: ResourceGraphFocusProps) {
  if (loading) {
    return (
      <section className="content-card">
        <h2 className="card-title">资源图谱</h2>
        <p className="muted">正在加载资源图谱...</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="content-card">
        <h2 className="card-title">资源图谱</h2>
        <p className="error">{error}</p>
      </section>
    );
  }

  if (!graph) {
    return (
      <section className="content-card empty-card">
        <h2>暂无资源图谱</h2>
        <p>当前平台还没有加载图谱数据。</p>
      </section>
    );
  }

  const focusedNodes = getFocusedNodes(graph, focusedNodeIds);
  const adjacentEdges = getAdjacentEdges(graph, focusedNodeIds);

  return (
    <section className="content-card graph-focus">
      <div className="card-header">
        <div>
          <h2 className="card-title">资源图谱</h2>
          <p className="card-subtitle">聚焦查看平台、插件、MCP、Skill 和配置之间的关系。</p>
        </div>
        <span className="card-count">{graph.stats.totalNodeCount}</span>
      </div>

      <div className="graph-focus-layout">
        <div className="graph-node-list">
          <div className="subsection-heading">节点</div>
          {graph.nodes.map((node) => (
            <button
              key={node.id}
              type="button"
              className={
                focusedNodeIds.includes(node.id)
                  ? "graph-node-pill graph-node-pill-active"
                  : "graph-node-pill"
              }
              onClick={() => onFocusNodeIdsChange([node.id])}
            >
              <span>{node.kind}</span>
              <strong>{node.name}</strong>
            </button>
          ))}
        </div>

        <div className="graph-adjacency">
          <div className="subsection-heading">当前聚焦</div>
          <div className="graph-focused-nodes">
            {focusedNodes.map((node) => (
              <div key={node.id} className="graph-focused-node">
                <strong>{getNodeLabel(node)}</strong>
                <span>{node.location ?? node.source}</span>
              </div>
            ))}
          </div>

          <div className="subsection-heading">关系解释</div>
          <div className="graph-edge-list">
            {adjacentEdges.length > 0 ? (
              adjacentEdges.map((edge) => renderEdge(graph, edge))
            ) : (
              <p className="muted">当前节点暂无一阶关系。</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
```

- [ ] **Step 3: Render graph section**

Modify `packages/web/src/app.tsx`:

```ts
import { ResourceGraphFocus } from "./components/resource-graph-focus";
```

Add section item:

```ts
sections.push({
  id: "graph",
  label: "资源图谱",
  meta: resourceGraph ? `${resourceGraph.stats.totalNodeCount} 个节点` : "关系解释",
});
```

Render:

```tsx
{currentSection === "graph" ? (
  <ResourceGraphFocus
    graph={resourceGraph}
    loading={graphLoading}
    error={graphError}
    focusedNodeIds={focusedGraphNodeIds}
    onFocusNodeIdsChange={setFocusedGraphNodeIds}
  />
) : null}
```

- [ ] **Step 4: Add graph styles**

Append to `packages/web/src/styles.css`:

```css
.graph-focus-layout {
  display: grid;
  grid-template-columns: 260px minmax(0, 1fr);
  gap: 14px;
}

.graph-node-list {
  max-height: 620px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.graph-node-pill {
  border: 1px solid var(--border-soft);
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--text-primary);
  padding: 8px 10px;
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 2px;
  cursor: pointer;
}

.graph-node-pill span {
  color: var(--text-secondary);
  font-size: 11px;
}

.graph-node-pill-active {
  border-color: rgba(21, 112, 239, 0.34);
  background: rgba(219, 234, 254, 0.56);
}

.graph-adjacency {
  min-width: 0;
}

.graph-focused-nodes,
.graph-edge-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 14px;
}

.graph-focused-node,
.graph-edge-row {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
  background: rgba(255, 255, 255, 0.72);
}

.graph-focused-node {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.graph-focused-node span,
.graph-edge-row small {
  color: var(--text-secondary);
  word-break: break-word;
}

.graph-edge-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
}

.graph-edge-row small {
  grid-column: 1 / -1;
}

@media (max-width: 900px) {
  .graph-focus-layout {
    grid-template-columns: 1fr;
  }
}
```

- [ ] **Step 5: Run web verification**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
```

Expected: PASS.

- [ ] **Step 6: Commit Task 5**

```bash
rtk git add packages/web/src/components/resource-graph-focus.tsx packages/web/src/app.tsx packages/web/src/styles.css
rtk git commit -m "Add focused Resource Graph view" \
  -m "Health diagnostics need explainability, so this adds a focused graph view for nodes, adjacent relationships, confidence, and evidence reasons." \
  -m "Rejected: Freeform graph canvas | too much visual complexity for first implementation" \
  -m "Confidence: medium" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck; pnpm --filter @ai-platform-manager/web build"
```

---

## Task 6: Enhance Migration Preview With Health and Closure Context

**Files:**
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add helper for selected migration diagnostics**

Modify `packages/web/src/app.tsx`:

```ts
const healthIssuesByResourceId = useMemo(() => {
  const next = new Map<string, DiagnosticIssue[]>();

  for (const issue of healthReport?.issues ?? []) {
    for (const resourceRef of issue.resourceRefs) {
      const issues = next.get(resourceRef.id) ?? [];
      issues.push(issue);
      next.set(resourceRef.id, issues);
    }
  }

  return next;
}, [healthReport]);
```

Add helper:

```ts
const selectedMigrationHealthIssues = useMemo(() => {
  const selectedIds = new Set(selectedMigrationItems.map((item) => item.id));
  const issues = new Map<string, DiagnosticIssue>();

  for (const itemId of selectedIds) {
    for (const issue of healthIssuesByResourceId.get(itemId) ?? []) {
      issues.set(issue.id, issue);
    }
  }

  return [...issues.values()];
}, [healthIssuesByResourceId, selectedMigrationItems]);
```

- [ ] **Step 2: Render closure and risk summary**

Inside migration section, after `migration-selected-summary`, add:

```tsx
{selectedMigrationItems.length > 0 ? (
  <div className="migration-safety-summary">
    <div>
      <strong>依赖闭包</strong>
      <span>
        {migrationKind === "mcp"
          ? `将同时考虑 ${relatedSkillsForSelectedMcps.length} 个关联技能`
          : migrationKind === "plugin"
            ? `将同时考虑 ${relatedResourcesForSelectedPlugins.length} 个插件子资源`
            : "当前为独立技能迁移"}
      </span>
    </div>
    <div>
      <strong>健康风险</strong>
      <span>
        {selectedMigrationHealthIssues.length > 0
          ? `${selectedMigrationHealthIssues.length} 条相关诊断项`
          : "未发现相关阻塞或风险"}
      </span>
    </div>
    <div>
      <strong>安全边界</strong>
      <span>执行前应生成预览；写入侧必须保留 changedFiles，后续任务再补 backupFiles。</span>
    </div>
  </div>
) : null}
```

- [ ] **Step 3: Show related diagnostics near migration plan**

Below migration error block, add:

```tsx
{selectedMigrationHealthIssues.length > 0 ? (
  <div className="migration-diagnostic-list">
    <div className="subsection-heading">相关诊断</div>
    {selectedMigrationHealthIssues.map((issue) => (
      <button
        key={issue.id}
        type="button"
        className="migration-diagnostic-item"
        onClick={() => {
          setSelectedHealthIssueId(issue.id);
          setCurrentSection("health");
        }}
      >
        <span className={issue.severity === "blocker" ? "status-pill status-failed" : "status-pill status-secret"}>
          {issue.severity === "blocker" ? "阻塞" : "风险"}
        </span>
        <strong>{issue.title}</strong>
      </button>
    ))}
  </div>
) : null}
```

- [ ] **Step 4: Add styles**

Append to `packages/web/src/styles.css`:

```css
.migration-safety-summary {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.migration-safety-summary > div {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  padding: 10px 12px;
  background: rgba(248, 252, 255, 0.82);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.migration-safety-summary span {
  color: var(--text-secondary);
  font-size: 12px;
}

.migration-diagnostic-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.migration-diagnostic-item {
  border: 1px solid var(--border-soft);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--text-primary);
  padding: 8px 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  text-align: left;
  cursor: pointer;
}

@media (max-width: 900px) {
  .migration-safety-summary {
    grid-template-columns: 1fr;
  }
}
```

- [ ] **Step 5: Run web verification**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
```

Expected: PASS.

- [ ] **Step 6: Commit Task 6**

```bash
rtk git add packages/web/src/app.tsx packages/web/src/styles.css
rtk git commit -m "Show health context in migration previews" \
  -m "Migration needs to explain dependency closure and known risks before writes, so this adds health-linked diagnostics and safety context to the migration preview UI." \
  -m "Confidence: medium" \
  -m "Scope-risk: narrow" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck; pnpm --filter @ai-platform-manager/web build"
```

---

## Task 7: Document and Verify End-to-End Governance Workflow

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update README commands**

Add under CLI section:

```md
pnpm cli health --platform cursor --json
```

Add text:

```md
`health` 会基于平台 snapshot 和 Resource Graph 生成体检报告，输出阻塞问题、风险问题、优化建议和健康项。该命令不输出 `valueRaw`，只提供脱敏配置预览和安全操作建议。
```

- [ ] **Step 2: Update README UI description**

In the usage section, add:

```md
- `体检中心`：默认入口，展示健康分、阻塞问题、风险问题、优化建议和健康项。
- `资源图谱`：聚焦展示平台、插件、MCP、Skill 和配置之间的关系，解释归属 reason 和 confidence。
```

- [ ] **Step 3: Run full verification**

Run:

```bash
pnpm typecheck
pnpm test
pnpm build
rtk cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
pnpm --silent cli health --platform cursor --json > /tmp/agentdeck-health-cursor.json
node -e 'const fs=require("fs"); const text=fs.readFileSync("/tmp/agentdeck-health-cursor.json","utf8"); const data=JSON.parse(text); if (text.includes("valueRaw")) process.exit(1); console.log(JSON.stringify({platform:data.platformId, score:data.summary.score, issues:data.issues.length, hasValueRaw:text.includes("valueRaw")}, null, 2));'
```

Expected:

- `pnpm typecheck` exits `0`.
- `pnpm test` exits `0`.
- `pnpm build` exits `0`.
- `cargo fmt --check` exits `0`.
- `cargo check` exits `0`.
- CLI JSON parse succeeds and prints `hasValueRaw: false`.

- [ ] **Step 4: Manual browser verification**

Run dev server:

```bash
pnpm dev
```

Open:

```text
http://localhost:5173/
```

Verify manually:

```text
1. Selecting Cursor opens 体检中心 by default.
2. Health summary renders score and issue counts.
3. Clicking a blocker/warning shows issue details.
4. Copy env snippet copies placeholder text, not raw secret.
5. Open graph action switches to 资源图谱.
6. Migration action switches to 迁移接入 with selected resource.
```

Stop dev server after verification.

- [ ] **Step 5: Commit Task 7**

```bash
rtk git add README.md
rtk git commit -m "Document health governance workflow" \
  -m "Users need a clear operating model for health reports, graph explanations, and migration safety, so this documents the new CLI and UI workflow." \
  -m "Confidence: high" \
  -m "Scope-risk: narrow" \
  -m "Tested: pnpm typecheck; pnpm test; pnpm build; rtk cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml; rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml; pnpm --silent cli health --platform cursor --json"
```

---

## Self-Review Checklist

**Spec coverage**

- Resource体检中心：Task 1, Task 2, Task 3, Task 4.
- 配置修复建议：Task 1 remediation actions, Task 4 action UI.
- 迁移增强：Task 6.
- Resource Graph 可视化：Task 5.
- 安全边界：Task 1 no raw secret tests, Task 2 sanitized API/CLI tests, Task 7 CLI raw-value verification.

**Placeholder scan**

- Placeholder scan completed cleanly.
- All test commands are explicit.

**Type consistency**

- `HealthReport`, `DiagnosticIssue`, `RemediationAction`, `ResourceRef`, and `ConfigRef` are defined in Task 1 before later tasks use them.
- `getPlatformHealth` is introduced in core manager before server/CLI/Tauri/web use it.
- Web action names match `RemediationActionType`.

**Known execution risks**

- `packages/web/src/app.tsx` is already large. This plan introduces `health-center.tsx` and `resource-graph-focus.tsx` to avoid making it significantly worse, but action wiring still touches `app.tsx`.
- Existing uncommitted snapshot/packaging work must not be reverted. Task 0 explicitly protects it.
- One-click rollback is intentionally out of scope; migration safety first exposes context and backup expectations.
