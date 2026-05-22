# Migration Acceptance Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a V1 migration acceptance center that records post-migration proof, lightweight MCP/config validation, and distribution baseline checks.

**Architecture:** Core owns the shared acceptance model and deterministic report summarization. Server runs acceptance after governed migration writes, persists the result inside `ChangeRecord`, and exposes rerun/read routes under the existing session-token protected change center. Web renders acceptance status inside the migration result and recent change history. Distribution validation stays local and lightweight through a root script plus README documentation.

**Tech Stack:** TypeScript, Fastify, Node filesystem and process APIs, Vitest, React, Vite, existing HTTP session-token protection, pnpm workspace scripts.

---

## Scope

Included:

- Acceptance report model in `packages/core`.
- Pure acceptance report summary helpers in `packages/core`.
- Server-side migration acceptance service.
- Acceptance execution after governed migration completion.
- Acceptance read/rerun routes.
- Web API helpers and UI rendering for acceptance status, evidence, and remediation.
- Lightweight distribution baseline script and README usage.

Excluded:

- Running real MCP business API calls.
- Fetching remote HTTP MCP endpoints.
- Auto-fixing missing configuration.
- Tauri direct-mode acceptance commands.
- Code signing, notarization, and auto-update.

---

## File Structure

**Core**

- Modify `packages/core/src/types.ts`
  - Add `AcceptanceStatus`, `AcceptanceCheckKind`, `AcceptanceRemediationAction`, `AcceptanceCheck`, and `AcceptanceReport`.
  - Add optional `acceptance?: AcceptanceReport` to `ChangeRecord`.
- Modify `packages/core/src/index.ts`
  - Export new acceptance types and helper functions.
- Create `packages/core/src/acceptance/acceptance-report.ts`
  - Pure helpers: `summarizeAcceptanceChecks`, `getAcceptanceReportStatus`, and `buildAcceptanceReport`.
- Create `packages/core/src/acceptance/acceptance-report.test.ts`
  - Unit tests for status precedence, summary counts, and deterministic timestamps.

**Server**

- Create `packages/server/src/services/migration-acceptance-service.ts`
  - Runs static target-resource detection, config satisfaction checks, and MCP lightweight local validation.
- Create `packages/server/src/services/migration-acceptance-service.test.ts`
  - Unit tests with mock `PlatformManager` snapshots.
- Modify `packages/server/src/services/governed-migration-service.ts`
  - Inject acceptance service and attach acceptance report to completed migration records.
- Modify `packages/server/src/services/governed-migration-service.test.ts`
  - Verify completed records include acceptance and failed migrations do not run acceptance.
- Modify `packages/server/src/routes/changes.ts`
  - Add `GET /changes/:id/acceptance` and `POST /changes/:id/acceptance/run`.
- Modify `packages/server/src/routes/changes.test.ts`
  - Verify read/rerun behavior, missing change handling, and POST session protection through app-level tests.
- Modify `packages/server/src/app.ts`
  - Instantiate `MigrationAcceptanceService` and pass it to change routes.

**Web**

- Modify `packages/web/src/lib/api.ts`
  - Add `getChangeAcceptance(id)` and `runChangeAcceptance(id)`.
- Modify `packages/web/tests/api.test.ts`
  - Verify acceptance API paths and HTTP-only behavior.
- Modify `packages/web/src/app.tsx`
  - Render acceptance result in latest migration result and recent changes.
  - Add rerun acceptance action for completed migration changes.
- Modify `packages/web/src/styles.css`
  - Add compact acceptance pill, check list, and evidence styles.

**Distribution**

- Create `scripts/check-distribution-baseline.mjs`
  - Checks package metadata and known Electron/Tauri artifact locations.
  - Default mode reports warnings for missing artifacts and exits `0`.
  - `--strict` exits non-zero when expected artifacts are missing.
- Modify `package.json`
  - Add `check:distribution`.
- Modify `README.md`
  - Document acceptance center behavior, API routes, UI usage, and distribution baseline command.

---

## Task 0: Protect Current Baseline

**Files:**

- Inspect only

- [ ] **Step 1: Confirm branch and clean working tree**

Run:

```bash
rtk git branch --show-current
rtk git status --short
```

Expected:

```text
codex/resource-graph
```

`rtk git status --short` should be empty. If it is not empty, inspect the files before editing and do not overwrite unrelated changes.

- [ ] **Step 2: Confirm the approved design spec exists**

Run:

```bash
test -f docs/superpowers/specs/2026-05-23-migration-acceptance-center-design.md
```

Expected: exit code `0`.

- [ ] **Step 3: Run focused baseline checks**

Before running test commands, inspect active stale Jest/Vitest runners using the local Jest process guard workflow.

Run:

```bash
pnpm --filter @ai-platform-manager/core typecheck
pnpm --filter @ai-platform-manager/server typecheck
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: all commands exit `0`.

Do not commit in this task unless a baseline issue must be fixed before implementation.

---

## Task 1: Add Core Acceptance Types and Helpers

**Files:**

- Modify: `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/src/acceptance/acceptance-report.ts`
- Create: `packages/core/src/acceptance/acceptance-report.test.ts`

- [ ] **Step 1: Add failing acceptance helper tests**

Create `packages/core/src/acceptance/acceptance-report.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import type { AcceptanceCheck } from "../types.js";
import {
  buildAcceptanceReport,
  getAcceptanceReportStatus,
  summarizeAcceptanceChecks,
} from "./acceptance-report.js";

const baseCheck = {
  id: "resource-detected:skill:demo",
  kind: "target_resource_detected",
  title: "目标资源已识别",
  description: "目标平台扫描到了迁移后的资源。",
  evidence: ["target=codex", "resource=skill:demo"],
  remediation: [],
} satisfies Omit<AcceptanceCheck, "status">;

describe("acceptance report helpers", () => {
  it("summarizes check counts by status", () => {
    const summary = summarizeAcceptanceChecks([
      { ...baseCheck, status: "passed" },
      { ...baseCheck, id: "config:missing", status: "warning" },
      { ...baseCheck, id: "mcp:failed", status: "failed" },
      { ...baseCheck, id: "mcp:skipped", status: "skipped" },
    ]);

    expect(summary).toEqual({
      passed: 1,
      warning: 1,
      failed: 1,
      skipped: 1,
      total: 4,
    });
  });

  it("uses failed, warning, skipped, passed precedence", () => {
    expect(
      getAcceptanceReportStatus({
        passed: 3,
        warning: 0,
        failed: 1,
        skipped: 0,
        total: 4,
      }),
    ).toBe("failed");

    expect(
      getAcceptanceReportStatus({
        passed: 3,
        warning: 1,
        failed: 0,
        skipped: 0,
        total: 4,
      }),
    ).toBe("warning");

    expect(
      getAcceptanceReportStatus({
        passed: 0,
        warning: 0,
        failed: 0,
        skipped: 2,
        total: 2,
      }),
    ).toBe("skipped");

    expect(
      getAcceptanceReportStatus({
        passed: 2,
        warning: 0,
        failed: 0,
        skipped: 0,
        total: 2,
      }),
    ).toBe("passed");
  });

  it("builds deterministic reports from checks and date", () => {
    const report = buildAcceptanceReport(
      [{ ...baseCheck, status: "passed" }],
      new Date("2026-05-23T10:00:00.000Z"),
    );

    expect(report).toEqual({
      status: "passed",
      generatedAt: "2026-05-23T10:00:00.000Z",
      summary: {
        passed: 1,
        warning: 0,
        failed: 0,
        skipped: 0,
        total: 1,
      },
      checks: [{ ...baseCheck, status: "passed" }],
    });
  });
});
```

- [ ] **Step 2: Run the failing core test**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- acceptance-report
```

Expected: FAIL because `./acceptance-report.js` is missing.

- [ ] **Step 3: Add acceptance types**

Modify `packages/core/src/types.ts` after `ChangeStatus`:

```ts
export type AcceptanceStatus =
  | "passed"
  | "warning"
  | "failed"
  | "skipped";

export type AcceptanceCheckKind =
  | "target_resource_detected"
  | "required_config_satisfied"
  | "mcp_config_parseable"
  | "mcp_lightweight_startable"
  | "distribution_baseline";

export type AcceptanceRemediationActionType =
  | "open_target_resource"
  | "open_config"
  | "copy_env_snippet"
  | "rerun_acceptance"
  | "open_distribution_notes";

export interface AcceptanceRemediationAction {
  type: AcceptanceRemediationActionType;
  label: string;
  resourceId?: string;
  configKey?: string;
  snippet?: string;
}

export interface AcceptanceCheck {
  id: string;
  kind: AcceptanceCheckKind;
  status: AcceptanceStatus;
  title: string;
  description: string;
  evidence: string[];
  remediation: AcceptanceRemediationAction[];
}

export interface AcceptanceReportSummary {
  passed: number;
  warning: number;
  failed: number;
  skipped: number;
  total: number;
}

export interface AcceptanceReport {
  status: AcceptanceStatus;
  generatedAt: string;
  summary: AcceptanceReportSummary;
  checks: AcceptanceCheck[];
}
```

Modify `ChangeRecord`:

```ts
export interface ChangeRecord {
  id: string;
  type: "migration";
  status: ChangeStatus;
  createdAt: string;
  completedAt?: string;
  failedAt?: string;
  rolledBackAt?: string;
  sourcePlatform: string;
  targetPlatform: string;
  resources: ChangeResource[];
  plannedFiles: {
    create: string[];
    modify: string[];
  };
  changedFiles: string[];
  backupFiles: BackupFileRecord[];
  acceptance?: AcceptanceReport;
  error?: string;
}
```

- [ ] **Step 4: Add pure acceptance helpers**

Create `packages/core/src/acceptance/acceptance-report.ts`:

```ts
import type {
  AcceptanceCheck,
  AcceptanceReport,
  AcceptanceReportSummary,
  AcceptanceStatus,
} from "../types.js";

export function summarizeAcceptanceChecks(
  checks: AcceptanceCheck[],
): AcceptanceReportSummary {
  return checks.reduce<AcceptanceReportSummary>(
    (summary, check) => {
      summary[check.status] += 1;
      summary.total += 1;
      return summary;
    },
    {
      passed: 0,
      warning: 0,
      failed: 0,
      skipped: 0,
      total: 0,
    },
  );
}

export function getAcceptanceReportStatus(
  summary: AcceptanceReportSummary,
): AcceptanceStatus {
  if (summary.failed > 0) {
    return "failed";
  }

  if (summary.warning > 0) {
    return "warning";
  }

  if (summary.passed === 0 && summary.skipped > 0) {
    return "skipped";
  }

  return "passed";
}

export function buildAcceptanceReport(
  checks: AcceptanceCheck[],
  generatedAt = new Date(),
): AcceptanceReport {
  const summary = summarizeAcceptanceChecks(checks);

  return {
    status: getAcceptanceReportStatus(summary),
    generatedAt: generatedAt.toISOString(),
    summary,
    checks,
  };
}
```

- [ ] **Step 5: Export acceptance APIs**

Modify `packages/core/src/index.ts`:

```ts
export {
  buildAcceptanceReport,
  getAcceptanceReportStatus,
  summarizeAcceptanceChecks,
} from "./acceptance/acceptance-report.js";
```

Add these to the existing type export list:

```ts
  AcceptanceCheck,
  AcceptanceCheckKind,
  AcceptanceRemediationAction,
  AcceptanceRemediationActionType,
  AcceptanceReport,
  AcceptanceReportSummary,
  AcceptanceStatus,
```

- [ ] **Step 6: Verify and commit**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- acceptance-report
pnpm --filter @ai-platform-manager/core typecheck
```

Expected: all commands exit `0`.

Commit:

```bash
rtk git add packages/core/src/types.ts packages/core/src/index.ts packages/core/src/acceptance/acceptance-report.ts packages/core/src/acceptance/acceptance-report.test.ts
rtk git commit -m "Add acceptance report model" \
  -m "Migration changes need a durable post-write acceptance result, so core now exposes the shared report types and deterministic summary helpers." \
  -m "Confidence: high" \
  -m "Scope-risk: low" \
  -m "Tested: pnpm --filter @ai-platform-manager/core test -- acceptance-report; pnpm --filter @ai-platform-manager/core typecheck"
```

---

## Task 2: Add Server Migration Acceptance Service

**Files:**

- Create: `packages/server/src/services/migration-acceptance-service.ts`
- Create: `packages/server/src/services/migration-acceptance-service.test.ts`

- [ ] **Step 1: Add failing service tests**

Create `packages/server/src/services/migration-acceptance-service.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import type {
  ChangeRecord,
  PlatformDetailSnapshot,
  PlatformManager,
} from "@ai-platform-manager/core";

import { MigrationAcceptanceService } from "./migration-acceptance-service.js";

const completedChange: ChangeRecord = {
  id: "chg_acceptance",
  type: "migration",
  status: "completed",
  createdAt: "2026-05-23T10:00:00.000Z",
  completedAt: "2026-05-23T10:01:00.000Z",
  sourcePlatform: "cursor",
  targetPlatform: "codex",
  resources: [
    {
      kind: "mcp",
      id: "amap-maps-streamableHTTP",
      name: "amap-maps-streamableHTTP",
    },
  ],
  plannedFiles: {
    create: [],
    modify: ["/tmp/codex/mcp.json"],
  },
  changedFiles: ["/tmp/codex/mcp.json"],
  backupFiles: [
    {
      originalPath: "/tmp/codex/mcp.json",
      existedBefore: true,
    },
  ],
};

function createSnapshot(overrides: Partial<PlatformDetailSnapshot> = {}): PlatformDetailSnapshot {
  return {
    platform: {
      id: "codex",
      name: "Codex",
      status: "installed",
      installEvidence: [],
      configLocations: [],
      supportedCapabilities: ["skills", "mcps", "plugins", "config", "apply"],
    },
    skills: [],
    mcps: [
      {
        id: "amap-maps-streamableHTTP",
        kind: "mcp",
        name: "amap-maps-streamableHTTP",
        source: "codex",
        location: "/tmp/codex/mcp.json",
        enabled: true,
        rawConfigRef: "mcpServers.amap-maps-streamableHTTP",
        configHints: ["AMAP_MAPS_API_KEY"],
      },
    ],
    plugins: [],
    config: [
      {
        key: "mcpServers.amap-maps-streamableHTTP.url",
        valuePreview: "https://mcp.amap.com/mcp?key=********",
        valueSource: "platform_config",
        isSecret: true,
        secretType: "api_key",
        originFile: "/tmp/codex/mcp.json",
      },
    ],
    stats: {
      skills: { enabled: 0, discoverable: 0 },
      mcps: { enabled: 1, discoverable: 1 },
      plugins: { enabled: 0, discoverable: 0 },
    },
    generatedAt: "2026-05-23T10:02:00.000Z",
    ...overrides,
  };
}

function createManager(snapshot: PlatformDetailSnapshot): Pick<PlatformManager, "getPlatformSnapshot"> {
  return {
    async getPlatformSnapshot(platformId: string) {
      expect(platformId).toBe("codex");
      return snapshot;
    },
  };
}

describe("MigrationAcceptanceService", () => {
  it("passes when the target resource and required config are detected", async () => {
    const service = new MigrationAcceptanceService({
      platformManager: createManager(createSnapshot()) as PlatformManager,
    });

    const report = await service.runAcceptance(completedChange);

    expect(report.status).toBe("passed");
    expect(report.checks.map((check) => check.kind)).toContain("target_resource_detected");
    expect(report.checks.map((check) => check.kind)).toContain("mcp_config_parseable");
    expect(JSON.stringify(report)).not.toContain("valueRaw");
  });

  it("fails when the migrated resource is missing from the target snapshot", async () => {
    const service = new MigrationAcceptanceService({
      platformManager: createManager(createSnapshot({ mcps: [] })) as PlatformManager,
    });

    const report = await service.runAcceptance(completedChange);

    expect(report.status).toBe("failed");
    expect(report.checks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "target_resource_detected",
          status: "failed",
        }),
      ]),
    );
  });
});
```

- [ ] **Step 2: Run the failing service test**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- migration-acceptance-service
```

Expected: FAIL because `./migration-acceptance-service.js` is missing.

- [ ] **Step 3: Implement the service**

Create `packages/server/src/services/migration-acceptance-service.ts`:

```ts
import { access } from "node:fs/promises";
import { delimiter, isAbsolute } from "node:path";
import {
  buildAcceptanceReport,
  type AcceptanceCheck,
  type ChangeRecord,
  type ChangeResource,
  type ConfigEntry,
  type ExtensionItem,
  type PlatformDetailSnapshot,
  type PlatformManager,
} from "@ai-platform-manager/core";

interface MigrationAcceptanceServiceOptions {
  platformManager: PlatformManager;
}

interface ConfigEvidence {
  satisfied: boolean;
  evidence: string[];
}

function normalize(value: string) {
  return value.trim().toLowerCase();
}

function getSnapshotItems(snapshot: PlatformDetailSnapshot, resource: ChangeResource) {
  return resource.kind === "mcp" ? snapshot.mcps : snapshot.skills;
}

function findResource(snapshot: PlatformDetailSnapshot, resource: ChangeResource) {
  const expectedIds = new Set(
    [resource.id, resource.name].filter((value): value is string => Boolean(value)).map(normalize),
  );

  return getSnapshotItems(snapshot, resource).find((item) => {
    return expectedIds.has(normalize(item.id)) || expectedIds.has(normalize(item.name));
  });
}

function findConfigForKey(config: ConfigEntry[], key: string) {
  const normalizedKey = normalize(key);

  return config.find((entry) => {
    return (
      normalize(entry.key) === normalizedKey ||
      normalize(entry.key).endsWith(`.${normalizedKey}`) ||
      normalize(entry.key).includes(normalizedKey)
    );
  });
}

function getManualConfigKeys(item: ExtensionItem) {
  const requirementKeys = item.configRequirements
    ? item.configRequirements
        .filter((requirement) => requirement.category === "manual_required")
        .map((requirement) => requirement.key)
    : [];

  return [...new Set([...requirementKeys, ...(item.configHints ? item.configHints : [])])];
}

function checkConfigSatisfied(
  snapshot: PlatformDetailSnapshot,
  item: ExtensionItem,
): ConfigEvidence {
  const keys = getManualConfigKeys(item);

  if (keys.length === 0) {
    return {
      satisfied: true,
      evidence: ["resource has no manual config requirements"],
    };
  }

  const missing: string[] = [];
  const found: string[] = [];

  for (const key of keys) {
    const entry = findConfigForKey(snapshot.config, key);
    if (entry) {
      found.push(`${key} from ${entry.originFile}`);
    } else {
      missing.push(key);
    }
  }

  return {
    satisfied: missing.length === 0,
    evidence: [
      ...found.map((item) => `configured: ${item}`),
      ...missing.map((item) => `missing: ${item}`),
    ],
  };
}

function createTargetResourceCheck(resource: ChangeResource, item: ExtensionItem | undefined): AcceptanceCheck {
  const label = `${resource.kind}:${resource.name ? resource.name : resource.id}`;

  if (item) {
    return {
      id: `target-resource:${resource.kind}:${resource.id}`,
      kind: "target_resource_detected",
      status: "passed",
      title: "目标资源已识别",
      description: "目标平台扫描到了迁移后的资源。",
      evidence: [`expected=${label}`, `detected=${item.kind}:${item.id}`, `location=${item.location}`],
      remediation: [],
    };
  }

  return {
    id: `target-resource:${resource.kind}:${resource.id}`,
    kind: "target_resource_detected",
    status: "failed",
    title: "目标资源未识别",
    description: "迁移写入完成，但目标平台当前扫描结果中没有找到该资源。",
    evidence: [`expected=${label}`],
    remediation: [
      {
        type: "rerun_acceptance",
        label: "刷新后重新验收",
        resourceId: resource.id,
      },
    ],
  };
}

function createConfigCheck(resource: ChangeResource, item: ExtensionItem, configEvidence: ConfigEvidence): AcceptanceCheck {
  return {
    id: `required-config:${resource.kind}:${resource.id}`,
    kind: "required_config_satisfied",
    status: configEvidence.satisfied ? "passed" : "warning",
    title: configEvidence.satisfied ? "必需配置已满足" : "存在未满足配置",
    description: configEvidence.satisfied
      ? "目标资源声明的手工配置项已在目标平台配置中找到。"
      : "目标资源可能还需要补齐环境变量或平台配置后才能正常运行。",
    evidence: configEvidence.evidence,
    remediation: configEvidence.satisfied
      ? []
      : getManualConfigKeys(item).map((key) => ({
          type: "copy_env_snippet",
          label: `复制 ${key} 环境变量模板`,
          configKey: key,
          snippet: `export ${key}=`,
        })),
  };
}

function createMcpConfigCheck(resource: ChangeResource, item: ExtensionItem): AcceptanceCheck {
  const evidence = [
    item.rawConfigRef ? `rawConfigRef=${item.rawConfigRef}` : "rawConfigRef missing",
    `location=${item.location}`,
  ];

  return {
    id: `mcp-config:${resource.id}`,
    kind: "mcp_config_parseable",
    status: item.rawConfigRef || item.location ? "passed" : "failed",
    title: item.rawConfigRef || item.location ? "MCP 配置可识别" : "MCP 配置缺少可识别引用",
    description: item.rawConfigRef || item.location
      ? "当前扫描结果中包含 MCP 配置引用或来源路径。"
      : "当前扫描结果没有 MCP 配置引用，无法证明目标平台可以读取该 MCP。",
    evidence,
    remediation: item.rawConfigRef || item.location
      ? []
      : [
          {
            type: "open_config",
            label: "检查目标平台 MCP 配置",
            resourceId: resource.id,
          },
        ],
  };
}

async function isCommandResolvable(command: string) {
  if (isAbsolute(command)) {
    await access(command);
    return true;
  }

  const pathEntries = (process.env.PATH || "").split(delimiter).filter(Boolean);
  for (const pathEntry of pathEntries) {
    try {
      await access(`${pathEntry}/${command}`);
      return true;
    } catch {
      continue;
    }
  }

  return false;
}

function findMcpTransportConfig(snapshot: PlatformDetailSnapshot, item: ExtensionItem) {
  const ref = item.rawConfigRef ? item.rawConfigRef : `mcpServers.${item.id}`;
  const prefix = `${ref}.`;

  return {
    command: snapshot.config.find((entry) => entry.key === `${prefix}command`),
    url: snapshot.config.find((entry) => entry.key === `${prefix}url`),
  };
}

async function createMcpLightweightCheck(
  snapshot: PlatformDetailSnapshot,
  resource: ChangeResource,
  item: ExtensionItem,
): Promise<AcceptanceCheck> {
  const transport = findMcpTransportConfig(snapshot, item);

  if (transport.url) {
    const preview = transport.url.valuePreview;
    const parsed = new URL(preview.replace(/\*+/g, "redacted"));

    return {
      id: `mcp-lightweight:${resource.id}`,
      kind: "mcp_lightweight_startable",
      status: parsed.protocol === "http:" || parsed.protocol === "https:" ? "passed" : "warning",
      title: "HTTP MCP 配置格式已检查",
      description: "验收只检查 URL 结构，不发起远端请求。",
      evidence: [`url=${transport.url.valuePreview}`, `protocol=${parsed.protocol}`],
      remediation: [],
    };
  }

  if (transport.command?.valuePreview) {
    const command = transport.command.valuePreview.split(/\s+/)[0] || "";
    const resolvable = command.length > 0 && (await isCommandResolvable(command));

    return {
      id: `mcp-lightweight:${resource.id}`,
      kind: "mcp_lightweight_startable",
      status: resolvable ? "passed" : "warning",
      title: resolvable ? "MCP 命令可解析" : "MCP 命令未在 PATH 中确认",
      description: "验收只检查命令是否可解析，不启动 MCP 进程。",
      evidence: [`command=${command}`, `resolvable=${String(resolvable)}`],
      remediation: resolvable
        ? []
        : [
            {
              type: "open_config",
              label: "检查 MCP command 配置",
              resourceId: resource.id,
            },
          ],
    };
  }

  return {
    id: `mcp-lightweight:${resource.id}`,
    kind: "mcp_lightweight_startable",
    status: "skipped",
    title: "MCP 轻量启动检查已跳过",
    description: "当前脱敏配置中没有 URL 或 command 字段，无法执行轻量检查。",
    evidence: [`resource=${item.id}`, "transport config not visible in config list"],
    remediation: [],
  };
}

export class MigrationAcceptanceService {
  private readonly platformManager: PlatformManager;

  constructor(options: MigrationAcceptanceServiceOptions) {
    this.platformManager = options.platformManager;
  }

  async runAcceptance(record: ChangeRecord) {
    const snapshot = await this.platformManager.getPlatformSnapshot(record.targetPlatform);
    const checks: AcceptanceCheck[] = [];

    for (const resource of record.resources) {
      const item = findResource(snapshot, resource);
      checks.push(createTargetResourceCheck(resource, item));

      if (!item) {
        continue;
      }

      checks.push(createConfigCheck(resource, item, checkConfigSatisfied(snapshot, item)));

      if (resource.kind === "mcp") {
        checks.push(createMcpConfigCheck(resource, item));
        checks.push(await createMcpLightweightCheck(snapshot, resource, item));
      }
    }

    return buildAcceptanceReport(checks);
  }
}
```

- [ ] **Step 4: Verify service tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- migration-acceptance-service
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: all commands exit `0`.

- [ ] **Step 5: Commit**

```bash
rtk git add packages/server/src/services/migration-acceptance-service.ts packages/server/src/services/migration-acceptance-service.test.ts
rtk git commit -m "Add migration acceptance service" \
  -m "Post-migration proof now has a server-side service that re-scans the target platform and creates secret-safe acceptance checks." \
  -m "Confidence: medium-high" \
  -m "Scope-risk: medium" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- migration-acceptance-service; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 3: Attach Acceptance to Governed Migration Records

**Files:**

- Modify: `packages/server/src/services/governed-migration-service.ts`
- Modify: `packages/server/src/services/governed-migration-service.test.ts`

- [ ] **Step 1: Add failing governed migration tests**

Update `packages/server/src/services/governed-migration-service.test.ts` with two cases:

```ts
it("attaches acceptance report to completed migrations", async () => {
  const acceptanceService = {
    async runAcceptance() {
      return {
        status: "passed" as const,
        generatedAt: "2026-05-23T10:02:00.000Z",
        summary: {
          passed: 1,
          warning: 0,
          failed: 0,
          skipped: 0,
          total: 1,
        },
        checks: [],
      };
    },
  };

  const service = new GovernedMigrationService({
    platformManager,
    changeStore,
    acceptanceService,
  });

  const result = await service.applyMigration(validRequest);

  expect(result.change.acceptance?.status).toBe("passed");
  await expect(changeStore.getRecord(result.change.id)).resolves.toMatchObject({
    acceptance: {
      status: "passed",
    },
  });
});

it("stores warning acceptance report when acceptance execution throws", async () => {
  const service = new GovernedMigrationService({
    platformManager,
    changeStore,
    acceptanceService: {
      async runAcceptance() {
        throw new Error("scan unavailable");
      },
    },
  });

  const result = await service.applyMigration(validRequest);

  expect(result.change.acceptance).toMatchObject({
    status: "warning",
    checks: [
      expect.objectContaining({
        kind: "target_resource_detected",
        status: "warning",
      }),
    ],
  });
});
```

Adapt variable names to the existing test fixtures in the file.

- [ ] **Step 2: Run failing governed migration tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- governed-migration-service
```

Expected: FAIL because `GovernedMigrationServiceOptions` does not accept `acceptanceService`.

- [ ] **Step 3: Inject acceptance service**

Modify imports in `packages/server/src/services/governed-migration-service.ts`:

```ts
  AcceptanceReport,
  buildAcceptanceReport,
```

Add an interface:

```ts
interface MigrationAcceptanceRunner {
  runAcceptance(record: ChangeRecord): Promise<AcceptanceReport>;
}
```

Extend options:

```ts
interface GovernedMigrationServiceOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
  acceptanceService?: MigrationAcceptanceRunner;
}
```

Add a property:

```ts
private readonly acceptanceService?: MigrationAcceptanceRunner;
```

Set it in constructor:

```ts
this.acceptanceService = options.acceptanceService;
```

Add a helper method:

```ts
private async runAcceptance(record: ChangeRecord): Promise<AcceptanceReport | undefined> {
  if (!this.acceptanceService) {
    return undefined;
  }

  try {
    return await this.acceptanceService.runAcceptance(record);
  } catch (error) {
    return buildAcceptanceReport([
      {
        id: `acceptance-execution:${record.id}`,
        kind: "target_resource_detected",
        status: "warning",
        title: "验收执行未完成",
        description: "迁移写入已完成，但验收扫描执行失败。",
        evidence: [
          error instanceof Error ? error.message : "unknown acceptance execution error",
        ],
        remediation: [
          {
            type: "rerun_acceptance",
            label: "重新验收",
          },
        ],
      },
    ]);
  }
}
```

Replace the completed-record write with this sequence:

```ts
const completedRecordBeforeAcceptance: ChangeRecord = {
  ...baseRecord,
  status: "completed",
  completedAt: new Date().toISOString(),
  changedFiles: unique(results.flatMap((result) => result.changedFiles)),
  backupFiles: await this.changeStore.markHashesAfter(baseRecord.backupFiles),
};
const acceptance = await this.runAcceptance(completedRecordBeforeAcceptance);
const completedRecord: ChangeRecord = {
  ...completedRecordBeforeAcceptance,
  ...(acceptance ? { acceptance } : {}),
};
await this.changeStore.writeRecord(completedRecord);
```

- [ ] **Step 4: Verify governed migration tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- governed-migration-service
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: all commands exit `0`.

- [ ] **Step 5: Commit**

```bash
rtk git add packages/server/src/services/governed-migration-service.ts packages/server/src/services/governed-migration-service.test.ts
rtk git commit -m "Attach acceptance to migration changes" \
  -m "Governed migrations now persist post-write acceptance evidence alongside completed change records." \
  -m "Confidence: medium-high" \
  -m "Scope-risk: medium" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- governed-migration-service; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 4: Expose Acceptance Routes

**Files:**

- Modify: `packages/server/src/routes/changes.ts`
- Modify: `packages/server/src/routes/changes.test.ts`
- Modify: `packages/server/src/app.ts`

- [ ] **Step 1: Add failing route tests**

Update `packages/server/src/routes/changes.test.ts`:

```ts
it("returns acceptance for a completed change", async () => {
  const change = createCompletedChange(targetPath, backupPath);
  await changeStore.writeRecord({
    ...change,
    acceptance: {
      status: "passed",
      generatedAt: "2026-05-23T10:02:00.000Z",
      summary: {
        passed: 1,
        warning: 0,
        failed: 0,
        skipped: 0,
        total: 1,
      },
      checks: [],
    },
  });

  const response = await app.inject({
    method: "GET",
    url: `/changes/${change.id}/acceptance`,
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ status: "passed" });
});

it("reruns acceptance for a completed change", async () => {
  const change = createCompletedChange(targetPath, backupPath);
  await changeStore.writeRecord(change);

  const response = await app.inject({
    method: "POST",
    url: `/changes/${change.id}/acceptance/run`,
  });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toMatchObject({ status: "passed" });

  await expect(changeStore.getRecord(change.id)).resolves.toMatchObject({
    acceptance: {
      status: "passed",
    },
  });
});
```

Use the existing app setup and mock service conventions from the test file.

- [ ] **Step 2: Add route service dependency**

Modify `packages/server/src/routes/changes.ts`:

```ts
import { MigrationAcceptanceService } from "../services/migration-acceptance-service.js";
```

Extend options:

```ts
interface RegisterChangeRoutesOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
  acceptanceService?: MigrationAcceptanceService;
}
```

Instantiate governed service with the acceptance service:

```ts
const governedMigrationService = new GovernedMigrationService({
  ...options,
  acceptanceService: options.acceptanceService,
});
```

Add read route:

```ts
app.get("/changes/:id/acceptance", async (request, reply) => {
  const params = request.params as { id: string };
  const record = await options.changeStore.getRecord(params.id).catch(() => null);

  if (!record) {
    reply.code(404);
    return { message: `Unknown change: ${params.id}` };
  }

  if (!record.acceptance) {
    reply.code(404);
    return { message: `Change ${params.id} has no acceptance report.` };
  }

  return record.acceptance;
});
```

Add rerun route:

```ts
app.post("/changes/:id/acceptance/run", async (request, reply) => {
  const params = request.params as { id: string };
  const record = await options.changeStore.getRecord(params.id).catch(() => null);

  if (!record) {
    reply.code(404);
    return { message: `Unknown change: ${params.id}` };
  }

  if (record.status !== "completed") {
    reply.code(409);
    return { message: `Change ${params.id} is not completed.` };
  }

  if (!options.acceptanceService) {
    reply.code(503);
    return { message: "Acceptance service is not available." };
  }

  const acceptance = await options.acceptanceService.runAcceptance(record);
  await options.changeStore.writeRecord({ ...record, acceptance });

  return acceptance;
});
```

- [ ] **Step 3: Wire app service**

Modify `packages/server/src/app.ts`:

```ts
import { MigrationAcceptanceService } from "./services/migration-acceptance-service.js";
```

Create service near `changeStore`:

```ts
const acceptanceService = new MigrationAcceptanceService({ platformManager });
```

Pass it to `registerChangeRoutes`:

```ts
registerChangeRoutes(app, { platformManager, changeStore, acceptanceService });
```

and the prefixed route registration uses the same helper call.

- [ ] **Step 4: Verify route protection through app**

Add an app-level test in `packages/server/src/app.test.ts` or an existing app route test:

```ts
it("rejects acceptance rerun without session token", async () => {
  const app = buildApp();
  const response = await app.inject({
    method: "POST",
    url: "/api/changes/chg_missing/acceptance/run",
  });

  expect(response.statusCode).toBe(403);
  await app.close();
});
```

- [ ] **Step 5: Verify routes and commit**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- changes
pnpm --filter @ai-platform-manager/server test -- app
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: all commands exit `0`.

Commit:

```bash
rtk git add packages/server/src/routes/changes.ts packages/server/src/routes/changes.test.ts packages/server/src/app.ts packages/server/src/app.test.ts
rtk git commit -m "Expose migration acceptance routes" \
  -m "The change center now supports reading and rerunning acceptance reports through the existing protected HTTP surface." \
  -m "Confidence: medium-high" \
  -m "Scope-risk: medium" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- changes; pnpm --filter @ai-platform-manager/server test -- app; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 5: Add Web Acceptance API Client

**Files:**

- Modify: `packages/web/src/lib/api.ts`
- Modify: `packages/web/tests/api.test.ts`

- [ ] **Step 1: Add failing API tests**

Update `packages/web/tests/api.test.ts` with:

```ts
it("fetches change acceptance over HTTP", async () => {
  mockFetchOnce({
    status: "passed",
    generatedAt: "2026-05-23T10:02:00.000Z",
    summary: {
      passed: 1,
      warning: 0,
      failed: 0,
      skipped: 0,
      total: 1,
    },
    checks: [],
  });

  await expect(getChangeAcceptance("chg_1")).resolves.toMatchObject({
    status: "passed",
  });

  expect(fetch).toHaveBeenCalledWith("/api/changes/chg_1/acceptance");
});

it("reruns change acceptance with session token", async () => {
  mockSessionFetch();
  mockFetchOnce({
    status: "warning",
    generatedAt: "2026-05-23T10:03:00.000Z",
    summary: {
      passed: 0,
      warning: 1,
      failed: 0,
      skipped: 0,
      total: 1,
    },
    checks: [],
  });

  await expect(runChangeAcceptance("chg_1")).resolves.toMatchObject({
    status: "warning",
  });

  expect(fetch).toHaveBeenLastCalledWith(
    "/api/changes/chg_1/acceptance/run",
    expect.objectContaining({
      method: "POST",
    }),
  );
});
```

Use the existing test helper names from `packages/web/tests/api.test.ts`.

- [ ] **Step 2: Add client functions**

Modify imports in `packages/web/src/lib/api.ts`:

```ts
  AcceptanceReport,
```

Add functions after `getChange`:

```ts
export async function getChangeAcceptance(id: string) {
  assertChangeCenterHttpRuntime();
  return getJson<AcceptanceReport>(`/changes/${encodeURIComponent(id)}/acceptance`);
}

export async function runChangeAcceptance(id: string) {
  assertChangeCenterHttpRuntime();
  return postJson<Record<string, never>, AcceptanceReport>(
    `/changes/${encodeURIComponent(id)}/acceptance/run`,
    {},
  );
}
```

- [ ] **Step 3: Verify and commit**

Run:

```bash
pnpm --filter @ai-platform-manager/web test -- api
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: all commands exit `0`.

Commit:

```bash
rtk git add packages/web/src/lib/api.ts packages/web/tests/api.test.ts
rtk git commit -m "Add acceptance API client" \
  -m "The web app can now read and rerun migration acceptance reports through the change center HTTP API." \
  -m "Confidence: high" \
  -m "Scope-risk: low" \
  -m "Tested: pnpm --filter @ai-platform-manager/web test -- api; pnpm --filter @ai-platform-manager/web typecheck"
```

---

## Task 6: Render Acceptance in Migration UI

**Files:**

- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add rendering helpers**

In `packages/web/src/app.tsx`, add helper functions near existing change center helpers:

```tsx
function getAcceptanceStatusLabel(status: AcceptanceStatus) {
  const labels: Record<AcceptanceStatus, string> = {
    passed: "验收通过",
    warning: "需关注",
    failed: "验收失败",
    skipped: "已跳过",
  };

  return labels[status];
}

function getAcceptanceStatusTone(status: AcceptanceStatus) {
  const tones: Record<AcceptanceStatus, "success" | "warning" | "danger" | "muted"> = {
    passed: "success",
    warning: "warning",
    failed: "danger",
    skipped: "muted",
  };

  return tones[status];
}
```

Import `AcceptanceReport` and `AcceptanceStatus` from core types.

- [ ] **Step 2: Render acceptance summary on the latest migration result**

Add a compact panel under the existing latest migration result:

```tsx
{latestMigrationChange?.acceptance ? (
  <section className="acceptance-panel">
    <div className="acceptance-panel-header">
      <div>
        <h4>迁移验收</h4>
        <p>写入完成后的目标平台识别、配置和 MCP 轻量检查。</p>
      </div>
      <span
        className={`status-pill status-${getAcceptanceStatusTone(
          latestMigrationChange.acceptance.status,
        )}`}
      >
        {getAcceptanceStatusLabel(latestMigrationChange.acceptance.status)}
      </span>
    </div>
    <div className="acceptance-summary">
      <span>通过 {latestMigrationChange.acceptance.summary.passed}</span>
      <span>关注 {latestMigrationChange.acceptance.summary.warning}</span>
      <span>失败 {latestMigrationChange.acceptance.summary.failed}</span>
      <span>跳过 {latestMigrationChange.acceptance.summary.skipped}</span>
    </div>
    <AcceptanceCheckList report={latestMigrationChange.acceptance} />
  </section>
) : null}
```

Create `AcceptanceCheckList` in the same file:

```tsx
function AcceptanceCheckList({ report }: { report: AcceptanceReport }) {
  return (
    <div className="acceptance-check-list">
      {report.checks.map((check) => (
        <article className="acceptance-check" key={check.id}>
          <div className="acceptance-check-main">
            <span
              className={`status-pill status-${getAcceptanceStatusTone(
                check.status,
              )}`}
            >
              {getAcceptanceStatusLabel(check.status)}
            </span>
            <div>
              <strong>{check.title}</strong>
              <p>{check.description}</p>
            </div>
          </div>
          {check.evidence.length > 0 ? (
            <ul className="acceptance-evidence-list">
              {check.evidence.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
        </article>
      ))}
    </div>
  );
}
```

- [ ] **Step 3: Add recent-change rerun action**

Add state:

```tsx
const [acceptanceRerunChangeId, setAcceptanceRerunChangeId] = useState<string | null>(null);
```

Add handler:

```tsx
async function handleRerunAcceptance(changeId: string) {
  setAcceptanceRerunChangeId(changeId);
  setMigrationError(null);

  try {
    await runChangeAcceptance(changeId);
    await refreshChanges();
  } catch (error) {
    setMigrationError(error instanceof Error ? error.message : "重新验收失败。");
  } finally {
    setAcceptanceRerunChangeId(null);
  }
}
```

In each completed recent migration change row, render:

```tsx
<button
  className="secondary-action"
  disabled={acceptanceRerunChangeId === change.id}
  onClick={() => void handleRerunAcceptance(change.id)}
  type="button"
>
  {acceptanceRerunChangeId === change.id ? "验收中" : "重新验收"}
</button>
```

- [ ] **Step 4: Style acceptance UI**

Add to `packages/web/src/styles.css`:

```css
.acceptance-panel {
  border: 1px solid var(--border);
  border-radius: 22px;
  padding: 18px;
  background: color-mix(in srgb, var(--panel) 92%, var(--accent-soft));
}

.acceptance-panel-header,
.acceptance-check-main,
.acceptance-summary {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.acceptance-panel-header h4 {
  margin: 0;
  font-size: 18px;
}

.acceptance-panel-header p,
.acceptance-check p {
  margin: 4px 0 0;
  color: var(--muted);
}

.acceptance-summary {
  justify-content: flex-start;
  flex-wrap: wrap;
  margin-top: 14px;
  color: var(--muted);
  font-weight: 700;
}

.acceptance-check-list {
  display: grid;
  gap: 10px;
  margin-top: 14px;
}

.acceptance-check {
  border: 1px solid var(--border);
  border-radius: 18px;
  padding: 14px;
  background: var(--surface);
}

.acceptance-check-main {
  justify-content: flex-start;
}

.acceptance-evidence-list {
  margin: 10px 0 0;
  padding-left: 18px;
  color: var(--muted);
  font-size: 13px;
}
```

Reuse existing `.status-pill` and status tone classes where possible.

- [ ] **Step 5: Verify UI**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
```

Expected: all commands exit `0`.

Manual browser check:

1. Run `pnpm dev:both`.
2. Open `http://localhost:5173/`.
3. Perform a governed migration between two platforms using a safe duplicate/missing resource path.
4. Confirm latest result shows `迁移验收`.
5. Confirm recent changes show acceptance status and `重新验收` for completed changes.

- [ ] **Step 6: Commit**

```bash
rtk git add packages/web/src/app.tsx packages/web/src/styles.css
rtk git commit -m "Show migration acceptance results" \
  -m "The migration page now surfaces post-write acceptance proof and lets completed changes rerun local validation." \
  -m "Confidence: medium" \
  -m "Scope-risk: medium" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck; pnpm --filter @ai-platform-manager/web build; manual browser check"
```

---

## Task 7: Add Distribution Baseline Check

**Files:**

- Create: `scripts/check-distribution-baseline.mjs`
- Modify: `package.json`
- Modify: `README.md`

- [ ] **Step 1: Add distribution script**

Create `scripts/check-distribution-baseline.mjs`:

```js
#!/usr/bin/env node

import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

const root = process.cwd();
const strict = process.argv.includes("--strict");

const packageJson = JSON.parse(await readFile(join(root, "package.json"), "utf8"));

const expectedArtifacts = [
  "packages/desktop/release/mac-arm64/AgentDeck.app",
  "packages/desktop/release/mac-x64/AgentDeck.app",
  "packages/desktop-tauri/src-tauri/target/release/bundle/dmg",
];

async function exists(path) {
  try {
    await access(join(root, path));
    return true;
  } catch {
    return false;
  }
}

const artifacts = [];
for (const path of expectedArtifacts) {
  artifacts.push({
    path,
    exists: await exists(path),
  });
}

const missing = artifacts.filter((artifact) => !artifact.exists);
const report = {
  name: packageJson.name,
  version: packageJson.version,
  strict,
  artifacts,
  summary: {
    checked: artifacts.length,
    present: artifacts.length - missing.length,
    missing: missing.length,
  },
};

console.log(JSON.stringify(report, null, 2));

if (strict && missing.length > 0) {
  process.exitCode = 1;
}
```

- [ ] **Step 2: Add package script**

Modify root `package.json`:

```json
"check:distribution": "node scripts/check-distribution-baseline.mjs"
```

Keep script ordering near package/build scripts.

- [ ] **Step 3: Update README**

Add a section:

```md
### Migration Acceptance Center

Governed migrations create a change record and then run a local acceptance pass.
The acceptance report is stored on the change record and includes:

- target resource detection in the destination platform scan
- required manual configuration satisfaction based on visible config metadata
- MCP config parseability and lightweight URL/command validation

The acceptance pass never calls remote MCP endpoints and never returns raw secret values.

HTTP routes:

- `GET /api/changes/:id/acceptance`
- `POST /api/changes/:id/acceptance/run`

Write and rerun routes require the local AgentDeck session token.

### Distribution Baseline

After building Electron or Tauri artifacts, run:

```bash
pnpm check:distribution
```

For release verification, use strict mode:

```bash
pnpm check:distribution -- --strict
```

Default mode reports missing artifacts as warnings. Strict mode exits non-zero when expected artifacts are absent.
```

- [ ] **Step 4: Verify script and docs**

Run:

```bash
pnpm check:distribution
pnpm check:distribution -- --strict
```

Expected:

- Default command exits `0` and prints JSON.
- Strict command exits `0` only when all expected artifacts exist; otherwise exits non-zero with the same JSON report. If artifacts are not present in the local checkout, record that strict mode failed because artifacts are not built.

- [ ] **Step 5: Commit**

```bash
rtk git add scripts/check-distribution-baseline.mjs package.json README.md
rtk git commit -m "Add distribution baseline check" \
  -m "Release validation now has a lightweight script and README guidance for checking expected Electron and Tauri artifacts." \
  -m "Confidence: medium" \
  -m "Scope-risk: low" \
  -m "Tested: pnpm check:distribution; pnpm check:distribution -- --strict"
```

---

## Task 8: Full Verification and Review

**Files:**

- Inspect all changed files

- [ ] **Step 1: Run full checks**

Before the broad test run, inspect stale Jest/Vitest processes with the local Jest process guard workflow.

Run:

```bash
pnpm typecheck
CI=1 pnpm test
pnpm build
rtk cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
pnpm check:distribution
```

Expected: all commands exit `0`, except `pnpm check:distribution -- --strict` may fail when distributable artifacts are not currently built.

- [ ] **Step 2: Run HTTP smoke check**

Start the server:

```bash
pnpm --filter @ai-platform-manager/server dev
```

In another terminal, run:

```bash
curl -s http://localhost:4000/api/health
curl -s http://localhost:4000/api/changes?limit=1
```

Expected:

```json
{"ok":true}
```

The changes endpoint should return an array. If there is a completed migration with acceptance, also run:

```bash
curl -s http://localhost:4000/api/changes/<change-id>/acceptance
```

Expected: an `AcceptanceReport` JSON object without `valueRaw`.

- [ ] **Step 3: Inspect secret safety**

Run:

```bash
rtk rg -n "valueRaw" packages/server/src/services/migration-acceptance-service.ts packages/server/src/routes/changes.ts packages/web/src/app.tsx
```

Expected: no results in acceptance service, acceptance routes, or acceptance UI.

- [ ] **Step 4: Final git review**

Run:

```bash
rtk git status --short
rtk git log --oneline -8
```

Expected:

- `rtk git status --short` is empty after the final commit.
- Recent commits show the acceptance model, service, routes, web UI, and distribution baseline.

- [ ] **Step 5: Final response**

Respond with:

- What was implemented.
- Verification commands and outcomes.
- Known limitation: Tauri direct mode does not expose acceptance rerun in V1.
- Known limitation: MCP lightweight validation does not call remote endpoints or start business actions.

---

## Rollback Notes

If acceptance causes issues:

1. Revert UI rendering commit first to hide the feature while keeping records safe.
2. Revert route commit next to remove external access.
3. Revert governed migration integration to stop writing acceptance into new records.
4. Keep core types unless a release must remove every public type addition; existing JSON change records can safely contain ignored `acceptance` data.
