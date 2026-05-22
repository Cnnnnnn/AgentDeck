# Migration Change Center Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a V1 change center that wraps migration writes with durable change records, pre-write backups, and one-click rollback.

**Architecture:** Core owns shared change-center types and pure rollback-state helpers. Server owns filesystem persistence under `~/.agentdeck`, backup/restore operations, and governed migration orchestration over existing `PlatformManager` migration APIs. Web consumes the new change APIs and embeds recent changes, execution results, and rollback actions into the existing `迁移接入` page.

**Tech Stack:** TypeScript, Fastify, Node filesystem APIs, Vitest, React, existing local session-token POST protection.

---

## File Structure

**Core**

- Modify `packages/core/src/types.ts`
  - Add `ChangeStatus`, `ChangeResource`, `BackupFileRecord`, `ChangeRecord`, `GovernedMigrationApplyRequest`, and `GovernedMigrationApplyResult`.
- Modify `packages/core/src/index.ts`
  - Export the new types and helper.
- Create `packages/core/src/changes/change-record.ts`
  - Pure helpers: `canRollbackChange(record)` and `getChangeResourceKey(resource)`.
- Create `packages/core/src/changes/change-record.test.ts`
  - Unit tests for rollback eligibility and stable resource keys.

**Server**

- Create `packages/server/src/services/change-store.ts`
  - Filesystem store for `~/.agentdeck/changes` and `~/.agentdeck/backups`.
  - Responsibilities: record create/update/read/list, pre-write backup, rollback restore/delete.
- Create `packages/server/src/services/change-store.test.ts`
  - Uses temporary directories; verifies backup, restore, delete-new-file rollback, and record ordering.
- Create `packages/server/src/services/governed-migration-service.ts`
  - Orchestrates batch migration requests through `PlatformManager`.
  - Builds plans, rejects conflicts, creates backups, writes pending record, runs migrations, updates record.
- Create `packages/server/src/services/governed-migration-service.test.ts`
  - Verifies completed and failed change records without touching real home directories.
- Create `packages/server/src/routes/changes.ts`
  - Routes: `GET /changes`, `GET /changes/:id`, `POST /changes/migrations/apply`, `POST /changes/:id/rollback`.
- Create `packages/server/src/routes/changes.test.ts`
  - Fastify route tests for list/detail/apply/rollback and validation errors.
- Modify `packages/server/src/app.ts`
  - Register change routes at both root and `/api` prefix, preserving existing session-token protection for POST routes.

**Web**

- Modify `packages/web/src/lib/api.ts`
  - Add `listChanges`, `getChange`, `applyGovernedMigration`, and `rollbackChange`.
  - Change-center APIs are HTTP-only in V1 and throw a clear error in Tauri direct runtime.
- Modify `packages/web/src/app.tsx`
  - Replace migration execution from per-request `/migrations/apply` calls to `applyGovernedMigration({ requests })`.
  - Load recent changes when opening migration page.
  - Show recent changes, execution result, backup paths, and rollback button.
- Modify `packages/web/src/styles.css`
  - Add compact change-center styles for the migration page.

**Docs**

- Modify `README.md`
  - Add a short “变更中心” section after migration usage.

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

`git status --short` should be empty. If it is not empty, stop and inspect before editing; do not overwrite user changes.

- [ ] **Step 2: Confirm design spec exists**

Run:

```bash
test -f docs/superpowers/specs/2026-05-22-change-center-design.md
```

Expected: exit code `0`.

- [ ] **Step 3: Run baseline type checks**

Run:

```bash
pnpm --filter @ai-platform-manager/core typecheck
pnpm --filter @ai-platform-manager/server typecheck
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: all commands exit `0`.

Do not commit in this task unless a baseline fix is required.

---

## Task 1: Add Core Change Types and Pure Helpers

**Files:**
- Modify: `packages/core/src/types.ts`
- Modify: `packages/core/src/index.ts`
- Create: `packages/core/src/changes/change-record.ts`
- Create: `packages/core/src/changes/change-record.test.ts`

- [ ] **Step 1: Add failing helper tests**

Create `packages/core/src/changes/change-record.test.ts`:

```ts
import { describe, expect, it } from "vitest";

import type { ChangeRecord, ChangeResource } from "../types.js";
import { canRollbackChange, getChangeResourceKey } from "./change-record.js";

function createChange(overrides: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    id: "chg_test",
    type: "migration",
    status: "completed",
    createdAt: "2026-05-22T10:00:00.000Z",
    completedAt: "2026-05-22T10:01:00.000Z",
    sourcePlatform: "cursor",
    targetPlatform: "codex",
    resources: [
      {
        kind: "skill",
        id: "demo-skill",
        name: "demo-skill",
      },
    ],
    plannedFiles: {
      create: ["/tmp/demo-skill/SKILL.md"],
      modify: ["/tmp/codex/config.json"],
    },
    changedFiles: ["/tmp/demo-skill/SKILL.md", "/tmp/codex/config.json"],
    backupFiles: [
      {
        originalPath: "/tmp/codex/config.json",
        backupPath: "/tmp/backups/chg_test/config.json",
        existedBefore: true,
        sha256Before: "before",
        sha256After: "after",
      },
      {
        originalPath: "/tmp/demo-skill/SKILL.md",
        existedBefore: false,
        sha256After: "created",
      },
    ],
    ...overrides,
  };
}

describe("change record helpers", () => {
  it("allows rollback only for completed changes with backup records", () => {
    expect(canRollbackChange(createChange())).toBe(true);
    expect(canRollbackChange(createChange({ status: "pending" }))).toBe(false);
    expect(canRollbackChange(createChange({ status: "failed" }))).toBe(false);
    expect(canRollbackChange(createChange({ status: "rolled_back" }))).toBe(false);
    expect(canRollbackChange(createChange({ backupFiles: [] }))).toBe(false);
  });

  it("creates stable resource keys", () => {
    const resource: ChangeResource = {
      kind: "mcp",
      id: "amap-maps-streamableHTTP",
      name: "amap-maps-streamableHTTP",
    };

    expect(getChangeResourceKey(resource)).toBe("mcp:amap-maps-streamableHTTP");
  });
});
```

- [ ] **Step 2: Run failing core test**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- change-record
```

Expected: FAIL with an import or missing module error for `./change-record.js`.

- [ ] **Step 3: Add core types**

Modify `packages/core/src/types.ts` after `MigrationResult`:

```ts
export type ChangeStatus = "pending" | "completed" | "failed" | "rolled_back";

export interface ChangeResource {
  kind: "skill" | "mcp";
  id: string;
  name?: string;
}

export interface BackupFileRecord {
  originalPath: string;
  backupPath?: string;
  existedBefore: boolean;
  sha256Before?: string;
  sha256After?: string;
}

export interface ChangeRecord {
  id: string;
  type: "migration";
  status: ChangeStatus;
  createdAt: string;
  completedAt?: string;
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
  error?: string;
}

export interface GovernedMigrationApplyRequest {
  requests: MigrationRequest[];
}

export interface GovernedMigrationApplyResult {
  change: ChangeRecord;
  results: MigrationResult[];
}
```

- [ ] **Step 4: Add pure helper implementation**

Create `packages/core/src/changes/change-record.ts`:

```ts
import type { ChangeRecord, ChangeResource } from "../types.js";

export function canRollbackChange(record: ChangeRecord): boolean {
  return record.status === "completed" && record.backupFiles.length > 0;
}

export function getChangeResourceKey(resource: ChangeResource): string {
  return `${resource.kind}:${resource.id}`;
}
```

- [ ] **Step 5: Export types and helper**

Modify `packages/core/src/index.ts`:

```ts
export { canRollbackChange, getChangeResourceKey } from "./changes/change-record.js";
```

Add these names to the existing type export block:

```ts
BackupFileRecord,
ChangeRecord,
ChangeResource,
ChangeStatus,
GovernedMigrationApplyRequest,
GovernedMigrationApplyResult,
```

- [ ] **Step 6: Run core tests**

Run:

```bash
pnpm --filter @ai-platform-manager/core test -- change-record
pnpm --filter @ai-platform-manager/core typecheck
```

Expected: both commands exit `0`.

- [ ] **Step 7: Commit Task 1**

Run:

```bash
rtk git add packages/core/src/types.ts packages/core/src/index.ts packages/core/src/changes/change-record.ts packages/core/src/changes/change-record.test.ts
rtk git commit -m "Add change record core model" \
  -m "The migration change center needs a shared contract for records, backups, and rollback eligibility before server and UI work can safely build on it." \
  -m "Confidence: high" \
  -m "Scope-risk: narrow" \
  -m "Tested: pnpm --filter @ai-platform-manager/core test -- change-record; pnpm --filter @ai-platform-manager/core typecheck"
```

---

## Task 2: Add Filesystem Change Store

**Files:**
- Create: `packages/server/src/services/change-store.ts`
- Create: `packages/server/src/services/change-store.test.ts`

- [ ] **Step 1: Write failing change-store tests**

Create `packages/server/src/services/change-store.test.ts`:

```ts
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { ChangeRecord } from "@ai-platform-manager/core";

import { ChangeStore } from "./change-store.js";

let rootDir: string;

function createRecord(overrides: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    id: "chg_20260522_000001",
    type: "migration",
    status: "pending",
    createdAt: "2026-05-22T10:00:00.000Z",
    sourcePlatform: "cursor",
    targetPlatform: "codex",
    resources: [{ kind: "skill", id: "demo-skill", name: "demo-skill" }],
    plannedFiles: { create: [], modify: [] },
    changedFiles: [],
    backupFiles: [],
    ...overrides,
  };
}

describe("ChangeStore", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "agentdeck-change-store-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("writes and reads change records", async () => {
    const store = new ChangeStore({ rootDir });
    const record = createRecord();

    await store.writeRecord(record);

    await expect(store.getRecord(record.id)).resolves.toEqual(record);
  });

  it("lists recent change records newest first", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord(createRecord({ id: "old", createdAt: "2026-05-22T09:00:00.000Z" }));
    await store.writeRecord(createRecord({ id: "new", createdAt: "2026-05-22T10:00:00.000Z" }));

    await expect(store.listRecords(10)).resolves.toMatchObject([{ id: "new" }, { id: "old" }]);
  });

  it("backs up existing files before writes", async () => {
    const store = new ChangeStore({ rootDir });
    const configPath = join(rootDir, "target-config.json");
    await writeFile(configPath, "{\"before\":true}", "utf8");

    const backups = await store.backupFiles("chg_existing", [configPath]);

    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatchObject({
      originalPath: configPath,
      existedBefore: true,
    });
    expect(backups[0].backupPath).toContain("chg_existing");
    await expect(readFile(backups[0].backupPath!, "utf8")).resolves.toBe("{\"before\":true}");
    expect(backups[0].sha256Before).toBeTruthy();
  });

  it("records newly created files without creating fake backup content", async () => {
    const store = new ChangeStore({ rootDir });
    const newPath = join(rootDir, "new-skill", "SKILL.md");

    const backups = await store.backupFiles("chg_new", [newPath]);

    expect(backups).toEqual([
      {
        originalPath: newPath,
        existedBefore: false,
      },
    ]);
  });

  it("rolls back existing and newly created files", async () => {
    const store = new ChangeStore({ rootDir });
    const existingPath = join(rootDir, "settings.json");
    const newPath = join(rootDir, "new-skill", "SKILL.md");
    await writeFile(existingPath, "before", "utf8");
    const backups = await store.backupFiles("chg_rollback", [existingPath, newPath]);
    await writeFile(existingPath, "after", "utf8");
    await writeFile(newPath, "created", "utf8");

    await store.rollbackFiles(backups);

    await expect(readFile(existingPath, "utf8")).resolves.toBe("before");
    await expect(readFile(newPath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
```

- [ ] **Step 2: Run failing server test**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- change-store
```

Expected: FAIL with missing `./change-store.js`.

- [ ] **Step 3: Implement `ChangeStore`**

Create `packages/server/src/services/change-store.ts`:

```ts
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { homedir } from "node:os";
import type { BackupFileRecord, ChangeRecord } from "@ai-platform-manager/core";

interface ChangeStoreOptions {
  rootDir?: string;
}

const DEFAULT_AGENTDECK_DIR = ".agentdeck";

function sanitizePathSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]+/g, "_");
}

function getSafeBackupName(filePath: string) {
  const withoutRoot = filePath.replace(/^\/+/, "");
  return sanitizePathSegment(withoutRoot);
}

async function pathExists(filePath: string) {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

async function hashFile(filePath: string) {
  const content = await readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

export class ChangeStore {
  readonly rootDir: string;
  private readonly changesDir: string;
  private readonly backupsDir: string;

  constructor(options: ChangeStoreOptions = {}) {
    this.rootDir = options.rootDir ?? join(homedir(), DEFAULT_AGENTDECK_DIR);
    this.changesDir = join(this.rootDir, "changes");
    this.backupsDir = join(this.rootDir, "backups");
  }

  createChangeId(date = new Date()) {
    const timestamp = date.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    return `chg_${timestamp}_${randomUUID().slice(0, 8)}`;
  }

  async writeRecord(record: ChangeRecord) {
    await mkdir(this.changesDir, { recursive: true });
    await writeFile(this.getRecordPath(record.id), `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }

  async getRecord(changeId: string) {
    const content = await readFile(this.getRecordPath(changeId), "utf8");
    return JSON.parse(content) as ChangeRecord;
  }

  async listRecords(limit = 20) {
    await mkdir(this.changesDir, { recursive: true });
    const entries = await readdir(this.changesDir, { withFileTypes: true });
    const records: ChangeRecord[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) {
        continue;
      }

      const content = await readFile(join(this.changesDir, entry.name), "utf8");
      records.push(JSON.parse(content) as ChangeRecord);
    }

    return records
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit);
  }

  async backupFiles(changeId: string, filePaths: string[]): Promise<BackupFileRecord[]> {
    const backupRoot = join(this.backupsDir, sanitizePathSegment(changeId));
    await mkdir(backupRoot, { recursive: true });
    const records: BackupFileRecord[] = [];

    for (const filePath of [...new Set(filePaths)]) {
      const existedBefore = await pathExists(filePath);
      if (!existedBefore) {
        records.push({
          originalPath: filePath,
          existedBefore: false,
        });
        continue;
      }

      const backupPath = join(backupRoot, getSafeBackupName(filePath));
      await mkdir(dirname(backupPath), { recursive: true });
      await copyFile(filePath, backupPath);
      records.push({
        originalPath: filePath,
        backupPath,
        existedBefore: true,
        sha256Before: await hashFile(filePath),
      });
    }

    return records;
  }

  async markHashesAfter(records: BackupFileRecord[]) {
    const nextRecords: BackupFileRecord[] = [];

    for (const record of records) {
      if (!(await pathExists(record.originalPath))) {
        nextRecords.push(record);
        continue;
      }

      nextRecords.push({
        ...record,
        sha256After: await hashFile(record.originalPath),
      });
    }

    return nextRecords;
  }

  async rollbackFiles(records: BackupFileRecord[]) {
    for (const record of records) {
      if (!record.existedBefore) {
        await rm(record.originalPath, { force: true });
        continue;
      }

      if (!record.backupPath) {
        throw new Error(`Missing backup path for ${record.originalPath}.`);
      }

      await mkdir(dirname(record.originalPath), { recursive: true });
      await copyFile(record.backupPath, record.originalPath);
    }
  }

  private getRecordPath(changeId: string) {
    const safeChangeId = sanitizePathSegment(changeId);
    const recordPath = join(this.changesDir, `${safeChangeId}.json`);
    const relativePath = relative(this.changesDir, recordPath);

    if (relativePath.startsWith("..")) {
      throw new Error(`Invalid change id: ${changeId}`);
    }

    return recordPath;
  }
}
```

- [ ] **Step 4: Run change-store tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- change-store
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: both commands exit `0`.

- [ ] **Step 5: Commit Task 2**

Run:

```bash
rtk git add packages/server/src/services/change-store.ts packages/server/src/services/change-store.test.ts
rtk git commit -m "Add filesystem change store" \
  -m "The change center needs durable local records and backup/restore primitives, so this adds a focused filesystem store under the AgentDeck data directory." \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- change-store; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 3: Add Governed Migration Service

**Files:**
- Create: `packages/server/src/services/governed-migration-service.ts`
- Create: `packages/server/src/services/governed-migration-service.test.ts`

- [ ] **Step 1: Write failing governed migration tests**

Create `packages/server/src/services/governed-migration-service.test.ts`:

```ts
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

import { ChangeStore } from "./change-store.js";
import { GovernedMigrationService } from "./governed-migration-service.js";

class SourceAdapter implements PlatformAdapter {
  readonly id = "cursor";

  async detect(): Promise<Platform> {
    return {
      id: this.id,
      name: "Cursor",
      status: "installed",
      installEvidence: [],
      configLocations: [],
      supportedCapabilities: ["skills", "mcps", "config", "apply"],
    };
  }

  getOverview() {
    return this.detect();
  }

  async listItems(kind: ExtensionKind): Promise<ExtensionItem[]> {
    if (kind !== "skill") {
      return [];
    }

    return [{
      id: "demo-skill",
      kind: "skill",
      name: "Demo Skill",
      source: "filesystem",
      location: "/tmp/source/demo-skill/SKILL.md",
      enabled: true,
    }];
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

class TargetAdapter extends SourceAdapter {
  override readonly id = "codex";
  readonly configPath: string;
  readonly shouldFail: boolean;
  readonly migrationCalls: BuildMigrationPlanInput[] = [];

  constructor(configPath: string, shouldFail = false) {
    super();
    this.configPath = configPath;
    this.shouldFail = shouldFail;
  }

  override async buildMigrationPlan(input: BuildMigrationPlanInput): Promise<MigrationPlan> {
    return {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: this.id,
      kind: input.item.kind,
      itemId: input.item.id,
      itemName: input.item.name,
      operationType: "migrate_skill",
      filesToCreate: [],
      filesToModify: [this.configPath],
      conflicts: [],
      warnings: [],
    };
  }

  override async migrate(input: BuildMigrationPlanInput): Promise<MigrationResult> {
    this.migrationCalls.push(input);
    if (this.shouldFail) {
      throw new Error("target write failed");
    }

    await writeFile(this.configPath, "{\"after\":true}", "utf8");
    return {
      success: true,
      summary: "migrated Demo Skill",
      changedFiles: [this.configPath],
    };
  }
}

let rootDir: string;
let configPath: string;

describe("GovernedMigrationService", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "agentdeck-governed-migration-"));
    configPath = join(rootDir, "codex-settings.json");
    await writeFile(configPath, "{\"before\":true}", "utf8");
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("creates backups and completed change records around migrations", async () => {
    const target = new TargetAdapter(configPath);
    const service = new GovernedMigrationService({
      platformManager: new PlatformManager([new SourceAdapter(), target]),
      changeStore: new ChangeStore({ rootDir }),
    });

    const result = await service.applyMigration({
      requests: [{
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
      }],
    });

    expect(result.results).toEqual([{
      success: true,
      summary: "migrated Demo Skill",
      changedFiles: [configPath],
    }]);
    expect(result.change).toMatchObject({
      type: "migration",
      status: "completed",
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      changedFiles: [configPath],
      resources: [{ kind: "skill", id: "demo-skill", name: "Demo Skill" }],
    });
    expect(result.change.backupFiles[0]).toMatchObject({
      originalPath: configPath,
      existedBefore: true,
    });
    await expect(readFile(result.change.backupFiles[0].backupPath!, "utf8")).resolves.toBe("{\"before\":true}");
  });

  it("records failed changes without hiding the error", async () => {
    const service = new GovernedMigrationService({
      platformManager: new PlatformManager([new SourceAdapter(), new TargetAdapter(configPath, true)]),
      changeStore: new ChangeStore({ rootDir }),
    });

    await expect(
      service.applyMigration({
        requests: [{
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        }],
      }),
    ).rejects.toThrow("target write failed");

    const records = await new ChangeStore({ rootDir }).listRecords(10);
    expect(records[0]).toMatchObject({
      status: "failed",
      error: "target write failed",
    });
  });

  it("rejects migration plans with conflicts before writing", async () => {
    const target = new TargetAdapter(configPath);
    vi.spyOn(target, "buildMigrationPlan").mockResolvedValueOnce({
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      kind: "skill",
      itemId: "demo-skill",
      itemName: "Demo Skill",
      operationType: "migrate_skill",
      filesToCreate: [],
      filesToModify: [configPath],
      conflicts: ["target already exists"],
      warnings: [],
    });
    const service = new GovernedMigrationService({
      platformManager: new PlatformManager([new SourceAdapter(), target]),
      changeStore: new ChangeStore({ rootDir }),
    });

    await expect(
      service.applyMigration({
        requests: [{
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        }],
      }),
    ).rejects.toThrow("Migration has unresolved conflicts: target already exists");
    expect(target.migrationCalls).toEqual([]);
  });
});
```

- [ ] **Step 2: Run failing governed migration test**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- governed-migration-service
```

Expected: FAIL with missing `./governed-migration-service.js`.

- [ ] **Step 3: Implement governed migration service**

Create `packages/server/src/services/governed-migration-service.ts`:

```ts
import type {
  ChangeRecord,
  ChangeResource,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  PlatformManager,
} from "@ai-platform-manager/core";

import type { ChangeStore } from "./change-store.js";

interface GovernedMigrationServiceOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
}

interface PreparedMigration {
  request: MigrationRequest;
  plan: MigrationPlan;
}

function unique(values: string[]) {
  return [...new Set(values)];
}

function getErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Migration failed.";
}

function assertSingleRouteContext(requests: MigrationRequest[]) {
  const sourcePlatforms = new Set(requests.map((request) => request.sourcePlatform));
  const targetPlatforms = new Set(requests.map((request) => request.targetPlatform));

  if (requests.length === 0) {
    throw new Error("At least one migration request is required.");
  }

  if (sourcePlatforms.size !== 1 || targetPlatforms.size !== 1) {
    throw new Error("A governed migration change must use one source platform and one target platform.");
  }
}

function toChangeResource(plan: MigrationPlan): ChangeResource {
  return {
    kind: plan.kind === "mcp" ? "mcp" : "skill",
    id: plan.itemId,
    name: plan.itemName,
  };
}

export class GovernedMigrationService {
  private readonly platformManager: PlatformManager;
  private readonly changeStore: ChangeStore;

  constructor(options: GovernedMigrationServiceOptions) {
    this.platformManager = options.platformManager;
    this.changeStore = options.changeStore;
  }

  async applyMigration(input: GovernedMigrationApplyRequest): Promise<GovernedMigrationApplyResult> {
    const requests = input.requests;
    assertSingleRouteContext(requests);

    const prepared = await this.prepareMigrations(requests);
    const conflicts = prepared.flatMap(({ plan }) => plan.conflicts);
    if (conflicts.length > 0) {
      throw new Error(`Migration has unresolved conflicts: ${conflicts.join("; ")}`);
    }

    const changeId = this.changeStore.createChangeId();
    const createdAt = new Date().toISOString();
    const plans = prepared.map(({ plan }) => plan);
    const plannedFiles = {
      create: unique(plans.flatMap((plan) => plan.filesToCreate)),
      modify: unique(plans.flatMap((plan) => plan.filesToModify)),
    };
    const backupFiles = await this.changeStore.backupFiles(changeId, [
      ...plannedFiles.modify,
      ...plannedFiles.create,
    ]);
    const baseRecord: ChangeRecord = {
      id: changeId,
      type: "migration",
      status: "pending",
      createdAt,
      sourcePlatform: requests[0].sourcePlatform,
      targetPlatform: requests[0].targetPlatform,
      resources: plans.map(toChangeResource),
      plannedFiles,
      changedFiles: [],
      backupFiles,
    };

    await this.changeStore.writeRecord(baseRecord);

    try {
      const results: MigrationResult[] = [];
      for (const { request } of prepared) {
        results.push(await this.platformManager.migrate(request));
      }

      const changedFiles = unique(results.flatMap((result) => result.changedFiles));
      const completedRecord: ChangeRecord = {
        ...baseRecord,
        status: "completed",
        completedAt: new Date().toISOString(),
        changedFiles,
        backupFiles: await this.changeStore.markHashesAfter(baseRecord.backupFiles),
      };
      await this.changeStore.writeRecord(completedRecord);

      return {
        change: completedRecord,
        results,
      };
    } catch (error) {
      const failedRecord: ChangeRecord = {
        ...baseRecord,
        status: "failed",
        error: getErrorMessage(error),
      };
      await this.changeStore.writeRecord(failedRecord);
      throw error;
    }
  }

  private async prepareMigrations(requests: MigrationRequest[]): Promise<PreparedMigration[]> {
    const prepared: PreparedMigration[] = [];

    for (const request of requests) {
      prepared.push({
        request,
        plan: await this.platformManager.buildMigrationPlan(request),
      });
    }

    return prepared;
  }
}
```

- [ ] **Step 4: Run governed migration tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- governed-migration-service
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: both commands exit `0`.

- [ ] **Step 5: Commit Task 3**

Run:

```bash
rtk git add packages/server/src/services/governed-migration-service.ts packages/server/src/services/governed-migration-service.test.ts
rtk git commit -m "Add governed migration service" \
  -m "Migration writes need to be wrapped with plans, backups, and durable status updates, so this adds the orchestration layer for change-center execution." \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- governed-migration-service; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 4: Add Change Routes and Rollback API

**Files:**
- Create: `packages/server/src/routes/changes.ts`
- Create: `packages/server/src/routes/changes.test.ts`
- Modify: `packages/server/src/app.ts`

- [ ] **Step 1: Write failing route tests**

Create `packages/server/src/routes/changes.test.ts`:

```ts
import Fastify from "fastify";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ChangeRecord, PlatformManager } from "@ai-platform-manager/core";

import { ChangeStore } from "../services/change-store.js";
import { registerChangeRoutes } from "./changes.js";

let rootDir: string;

function createCompletedChange(path: string, backupPath: string): ChangeRecord {
  return {
    id: "chg_route",
    type: "migration",
    status: "completed",
    createdAt: "2026-05-22T10:00:00.000Z",
    completedAt: "2026-05-22T10:01:00.000Z",
    sourcePlatform: "cursor",
    targetPlatform: "codex",
    resources: [{ kind: "skill", id: "demo-skill", name: "demo-skill" }],
    plannedFiles: { create: [], modify: [path] },
    changedFiles: [path],
    backupFiles: [{
      originalPath: path,
      backupPath,
      existedBefore: true,
    }],
  };
}

describe("change routes", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "agentdeck-change-routes-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("lists and returns change records", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord(createCompletedChange("/tmp/demo", "/tmp/backup"));
    const app = Fastify();
    registerChangeRoutes(app, {
      platformManager: {} as PlatformManager,
      changeStore: store,
    });

    const listResponse = await app.inject({ method: "GET", url: "/changes?limit=5" });
    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.json()).toMatchObject([{ id: "chg_route" }]);

    const detailResponse = await app.inject({ method: "GET", url: "/changes/chg_route" });
    expect(detailResponse.statusCode).toBe(200);
    expect(detailResponse.json()).toMatchObject({ id: "chg_route", status: "completed" });
  });

  it("rolls back completed changes", async () => {
    const store = new ChangeStore({ rootDir });
    const targetPath = join(rootDir, "settings.json");
    const backupPath = join(rootDir, "backup.json");
    await writeFile(targetPath, "after", "utf8");
    await writeFile(backupPath, "before", "utf8");
    await store.writeRecord(createCompletedChange(targetPath, backupPath));
    const app = Fastify();
    registerChangeRoutes(app, {
      platformManager: {} as PlatformManager,
      changeStore: store,
    });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/rollback",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: "chg_route", status: "rolled_back" });
    await expect(readFile(targetPath, "utf8")).resolves.toBe("before");
  });

  it("rejects rollback for failed changes", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord({
      ...createCompletedChange("/tmp/demo", "/tmp/backup"),
      status: "failed",
      backupFiles: [],
    });
    const app = Fastify();
    registerChangeRoutes(app, {
      platformManager: {} as PlatformManager,
      changeStore: store,
    });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/rollback",
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      message: "Change chg_route cannot be rolled back.",
    });
  });
});
```

- [ ] **Step 2: Run failing route tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- changes
```

Expected: FAIL with missing `./changes.js`.

- [ ] **Step 3: Implement change routes**

Create `packages/server/src/routes/changes.ts`:

```ts
import { canRollbackChange, type GovernedMigrationApplyRequest, type PlatformManager } from "@ai-platform-manager/core";
import type { FastifyInstance } from "fastify";

import type { ChangeStore } from "../services/change-store.js";
import { GovernedMigrationService } from "../services/governed-migration-service.js";

interface RegisterChangeRoutesOptions {
  platformManager: PlatformManager;
  changeStore: ChangeStore;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isGovernedMigrationApplyRequest(value: unknown): value is GovernedMigrationApplyRequest {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const body = value as Partial<GovernedMigrationApplyRequest>;
  return Array.isArray(body.requests) && body.requests.length > 0 && body.requests.every((request) =>
    typeof request === "object" &&
    request !== null &&
    isNonEmptyString(request.sourcePlatform) &&
    isNonEmptyString(request.targetPlatform) &&
    (request.kind === "skill" || request.kind === "mcp") &&
    isNonEmptyString(request.itemId),
  );
}

export function registerChangeRoutes(
  app: FastifyInstance,
  options: RegisterChangeRoutesOptions,
) {
  const governedMigrationService = new GovernedMigrationService(options);

  app.get("/changes", async (request) => {
    const limitParam = (request.query as { limit?: string }).limit;
    const limit = limitParam ? Number.parseInt(limitParam, 10) : 20;

    return options.changeStore.listRecords(Number.isFinite(limit) ? limit : 20);
  });

  app.get("/changes/:id", async (request, reply) => {
    const params = request.params as { id: string };

    try {
      return await options.changeStore.getRecord(params.id);
    } catch {
      reply.code(404);
      return { message: `Unknown change: ${params.id}` };
    }
  });

  app.post("/changes/migrations/apply", async (request, reply) => {
    if (!isGovernedMigrationApplyRequest(request.body)) {
      reply.code(400);
      return { message: "Request body must include a non-empty requests array." };
    }

    return governedMigrationService.applyMigration(request.body);
  });

  app.post("/changes/:id/rollback", async (request, reply) => {
    const params = request.params as { id: string };
    const record = await options.changeStore.getRecord(params.id);

    if (!canRollbackChange(record)) {
      reply.code(409);
      return { message: `Change ${params.id} cannot be rolled back.` };
    }

    try {
      await options.changeStore.rollbackFiles(record.backupFiles);
      const rolledBackRecord = {
        ...record,
        status: "rolled_back" as const,
        rolledBackAt: new Date().toISOString(),
      };
      await options.changeStore.writeRecord(rolledBackRecord);
      return rolledBackRecord;
    } catch (error) {
      reply.code(500);
      return {
        message: error instanceof Error ? error.message : "Rollback failed.",
      };
    }
  });
}
```

- [ ] **Step 4: Register routes in the app**

Modify `packages/server/src/app.ts`:

```ts
import { ChangeStore } from "./services/change-store.js";
import { registerChangeRoutes } from "./routes/changes.js";
```

Create one store next to `platformManager`:

```ts
const changeStore = new ChangeStore();
```

Update `registerAllPlatformRoutes`:

```ts
function registerAllPlatformRoutes(app: FastifyInstance, sessionToken: string) {
  registerSessionRoutes(app, sessionToken);
  registerPlatformsRoutes(app, platformManager);
  registerPlatformDetailsRoutes(app, platformManager);
  registerPlatformApplyRoutes(app, platformManager);
  registerPlatformMigrationRoutes(app, platformManager);
  registerChangeRoutes(app, { platformManager, changeStore });
}
```

- [ ] **Step 5: Run server route tests**

Run:

```bash
pnpm --filter @ai-platform-manager/server test -- changes
pnpm --filter @ai-platform-manager/server test -- platforms
pnpm --filter @ai-platform-manager/server typecheck
```

Expected: all commands exit `0`. `platforms` test confirms POST routes still require session token through `buildApp()`.

- [ ] **Step 6: Commit Task 4**

Run:

```bash
rtk git add packages/server/src/routes/changes.ts packages/server/src/routes/changes.test.ts packages/server/src/app.ts
rtk git commit -m "Expose governed change routes" \
  -m "Users need to list, inspect, apply, and roll back migration changes through protected local APIs, so this registers the change-center route surface." \
  -m "Confidence: high" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/server test -- changes; pnpm --filter @ai-platform-manager/server test -- platforms; pnpm --filter @ai-platform-manager/server typecheck"
```

---

## Task 5: Add Web API Client and Migration Execution Wiring

**Files:**
- Modify: `packages/web/src/lib/api.ts`
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/tests/api.test.ts`

- [ ] **Step 1: Extend API tests**

Modify `packages/web/tests/api.test.ts` by adding a change fixture and HTTP tests:

```ts
import type { ChangeRecord, GovernedMigrationApplyResult, ResourceGraph } from "@ai-platform-manager/core";
```

Add after `RESOURCE_GRAPH_FIXTURE`:

```ts
const CHANGE_FIXTURE: ChangeRecord = {
  id: "chg_test",
  type: "migration",
  status: "completed",
  createdAt: "2026-05-22T10:00:00.000Z",
  completedAt: "2026-05-22T10:01:00.000Z",
  sourcePlatform: "cursor",
  targetPlatform: "codex",
  resources: [{ kind: "skill", id: "demo-skill", name: "demo-skill" }],
  plannedFiles: { create: [], modify: ["/tmp/codex/settings.json"] },
  changedFiles: ["/tmp/codex/settings.json"],
  backupFiles: [{
    originalPath: "/tmp/codex/settings.json",
    backupPath: "/tmp/.agentdeck/backups/chg_test/settings.json",
    existedBefore: true,
  }],
};

const GOVERNED_MIGRATION_RESULT_FIXTURE: GovernedMigrationApplyResult = {
  change: CHANGE_FIXTURE,
  results: [{
    success: true,
    summary: "migrated demo-skill",
    changedFiles: ["/tmp/codex/settings.json"],
  }],
};
```

Add a new `describe("change APIs", ...)` block:

```ts
describe("change APIs", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists changes over HTTP", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [CHANGE_FIXTURE],
    });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.listChanges(10)).resolves.toEqual([CHANGE_FIXTURE]);
    expect(fetchMock).toHaveBeenCalledWith("/api/changes?limit=10");
  });

  it("applies governed migrations with a session token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "session-token", headerName: "x-agentdeck-session" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => GOVERNED_MIGRATION_RESULT_FIXTURE,
      });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    const request = {
      requests: [{
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill" as const,
        itemId: "demo-skill",
      }],
    };
    await expect(api.applyGovernedMigration(request)).resolves.toEqual(GOVERNED_MIGRATION_RESULT_FIXTURE);
    expect(fetchMock).toHaveBeenLastCalledWith("/api/changes/migrations/apply", expect.objectContaining({
      method: "POST",
      headers: expect.objectContaining({
        "x-agentdeck-session": "session-token",
      }),
      body: JSON.stringify(request),
    }));
  });

  it("rolls back changes with a session token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "session-token", headerName: "x-agentdeck-session" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...CHANGE_FIXTURE, status: "rolled_back" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.rollbackChange("chg_test")).resolves.toMatchObject({ status: "rolled_back" });
    expect(fetchMock).toHaveBeenLastCalledWith("/api/changes/chg_test/rollback", expect.objectContaining({
      method: "POST",
    }));
  });

  it("fails clearly in Tauri runtime for V1 change APIs", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });

    const api = await import("../src/lib/api.js");
    await expect(api.listChanges()).rejects.toThrow("配置变更中心 V1 暂不支持 Tauri 直连模式。");
  });
});
```

- [ ] **Step 2: Run failing web API tests**

Run:

```bash
pnpm --filter @ai-platform-manager/web test -- api
```

Expected: FAIL because `listChanges`, `applyGovernedMigration`, and `rollbackChange` are not exported.

- [ ] **Step 3: Implement web API functions**

Modify `packages/web/src/lib/api.ts` imports:

```ts
  ChangeRecord,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
```

Add after `applyMigration`:

```ts
function assertChangeCenterHttpRuntime() {
  if (isTauriRuntime()) {
    throw new Error("配置变更中心 V1 暂不支持 Tauri 直连模式。");
  }
}

export async function listChanges(limit = 20) {
  assertChangeCenterHttpRuntime();
  return getJson<ChangeRecord[]>(`/changes?limit=${encodeURIComponent(String(limit))}`);
}

export async function getChange(id: string) {
  assertChangeCenterHttpRuntime();
  return getJson<ChangeRecord>(`/changes/${encodeURIComponent(id)}`);
}

export async function applyGovernedMigration(input: GovernedMigrationApplyRequest) {
  assertChangeCenterHttpRuntime();
  return postJson<GovernedMigrationApplyRequest, GovernedMigrationApplyResult>(
    "/changes/migrations/apply",
    input,
  );
}

export async function rollbackChange(id: string) {
  assertChangeCenterHttpRuntime();
  return postJson<Record<string, never>, ChangeRecord>(
    `/changes/${encodeURIComponent(id)}/rollback`,
    {},
  );
}
```

V1 intentionally supports HTTP-backed Web/Electron only. Tauri direct invoke remains on existing migration commands until a later plan adds CLI/Rust parity. The explicit runtime guard prevents a silent no-op or missing command error.

- [ ] **Step 4: Wire governed migration in app execution**

Modify imports in `packages/web/src/app.tsx`:

```ts
  ChangeRecord,
  GovernedMigrationApplyResult,
```

Modify API imports:

```ts
  applyGovernedMigration,
  listChanges,
  rollbackChange,
```

Add state near migration state:

```ts
const [changes, setChanges] = useState<ChangeRecord[]>([]);
const [changesLoading, setChangesLoading] = useState(false);
const [changesError, setChangesError] = useState<string | null>(null);
const [latestMigrationChange, setLatestMigrationChange] = useState<ChangeRecord | null>(null);
const [rollbackLoadingId, setRollbackLoadingId] = useState<string | null>(null);
```

Add helper near other loaders:

```ts
const loadRecentChanges = async () => {
  try {
    setChangesLoading(true);
    setChangesError(null);
    setChanges(await listChanges(10));
  } catch (error) {
    setChangesError(error instanceof Error ? error.message : "变更记录加载失败。");
  } finally {
    setChangesLoading(false);
  }
};
```

Add effect:

```ts
useEffect(() => {
  if (currentSection !== "migration") {
    return;
  }

  void loadRecentChanges();
}, [currentSection]);
```

In `executeMigration`, replace the `Promise.all(requests.map(...applyMigration...))` block with:

```ts
const governedResult: GovernedMigrationApplyResult = await applyGovernedMigration({ requests });
const failed = governedResult.results.filter((result) => !result.success);
const successCount = governedResult.results.length - failed.length;
setLatestMigrationChange(governedResult.change);
setChanges((current) => [governedResult.change, ...current.filter((item) => item.id !== governedResult.change.id)]);
```

Keep the existing failure handling after this block, but replace all `results` references with `governedResult.results`.

Add rollback handler:

```ts
const rollbackMigrationChange = async (changeId: string) => {
  const confirmed = typeof window === "undefined"
    ? true
    : window.confirm("回滚会按备份恢复文件，可能覆盖回滚后用户手动修改的内容。确认继续？");

  if (!confirmed) {
    return;
  }

  try {
    setRollbackLoadingId(changeId);
    const rolledBack = await rollbackChange(changeId);
    setChanges((current) => current.map((item) => (item.id === changeId ? rolledBack : item)));
    setLatestMigrationChange((current) => (current?.id === changeId ? rolledBack : current));
    showToast("success", `已回滚变更 ${changeId}`);
  } catch (error) {
    showToast("error", error instanceof Error ? error.message : "回滚失败。");
  } finally {
    setRollbackLoadingId(null);
  }
};
```

- [ ] **Step 5: Run focused web checks**

Run:

```bash
pnpm --filter @ai-platform-manager/web test -- api
pnpm --filter @ai-platform-manager/web typecheck
```

Expected: both commands exit `0`.

- [ ] **Step 6: Commit Task 5**

Run:

```bash
rtk git add packages/web/src/lib/api.ts packages/web/src/app.tsx packages/web/tests/api.test.ts
rtk git commit -m "Wire governed migration API client" \
  -m "The migration page needs to execute through the change center and surface change records, so this adds API client coverage and app-level execution state." \
  -m "Confidence: medium" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/web test -- api; pnpm --filter @ai-platform-manager/web typecheck"
```

---

## Task 6: Render Change Center UI in Migration Page

**Files:**
- Modify: `packages/web/src/app.tsx`
- Modify: `packages/web/src/styles.css`

- [ ] **Step 1: Add local UI formatting helpers**

In `packages/web/src/app.tsx`, add helpers near existing UI helpers:

```ts
function getChangeStatusLabel(status: ChangeRecord["status"]) {
  switch (status) {
    case "pending":
      return "执行中";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "rolled_back":
      return "已回滚";
  }
}

function getChangeStatusClassName(status: ChangeRecord["status"]) {
  switch (status) {
    case "completed":
      return "status-success";
    case "failed":
      return "status-failed";
    case "rolled_back":
      return "status-plain";
    case "pending":
      return "status-secret";
  }
}
```

- [ ] **Step 2: Render latest execution result**

Inside the migration section, after `migrationError` / `migrationTargetItemsError` / `healthError` messages, add:

```tsx
{latestMigrationChange ? (
  <div className="change-result-panel">
    <div className="detail-row">
      <strong>最近执行结果</strong>
      <span className={`status-pill ${getChangeStatusClassName(latestMigrationChange.status)}`}>
        {getChangeStatusLabel(latestMigrationChange.status)}
      </span>
    </div>
    <div className="change-file-grid">
      <div>
        <span className="detail-key">changeId</span>
        <code>{latestMigrationChange.id}</code>
      </div>
      <div>
        <span className="detail-key">changedFiles</span>
        <span>{latestMigrationChange.changedFiles.length}</span>
      </div>
      <div>
        <span className="detail-key">backupFiles</span>
        <span>{latestMigrationChange.backupFiles.length}</span>
      </div>
    </div>
  </div>
) : null}
```

- [ ] **Step 3: Render recent changes panel**

Inside the migration section, before `.migration-layout`, add:

```tsx
<div className="change-history-panel">
  <div className="card-header compact-card-header">
    <div>
      <h3 className="subsection-title">最近变更</h3>
      <p className="card-subtitle">迁移写入会记录备份和回滚状态。</p>
    </div>
    <button
      type="button"
      className="ghost-action-btn"
      disabled={changesLoading}
      onClick={() => void loadRecentChanges()}
    >
      {changesLoading ? "刷新中..." : "刷新"}
    </button>
  </div>
  {changesError ? <p className="error">{changesError}</p> : null}
  {changes.length > 0 ? (
    <div className="change-history-list">
      {changes.map((change) => (
        <div key={change.id} className="change-history-item">
          <div>
            <div className="change-history-title">
              <strong>{change.id}</strong>
              <span className={`status-pill ${getChangeStatusClassName(change.status)}`}>
                {getChangeStatusLabel(change.status)}
              </span>
            </div>
            <p className="muted">
              {change.sourcePlatform} → {change.targetPlatform} · {change.resources.length} 个资源 · {change.createdAt}
            </p>
          </div>
          <div className="change-history-actions">
            <span className="status-pill status-plain">{change.changedFiles.length} changed</span>
            <span className="status-pill status-plain">{change.backupFiles.length} backups</span>
            {change.status === "completed" ? (
              <button
                type="button"
                className="ghost-action-btn"
                disabled={rollbackLoadingId === change.id}
                onClick={() => void rollbackMigrationChange(change.id)}
              >
                {rollbackLoadingId === change.id ? "回滚中..." : "回滚"}
              </button>
            ) : null}
          </div>
        </div>
      ))}
    </div>
  ) : (
    <div className="empty-card compact-empty">
      <p>暂无迁移变更记录。</p>
    </div>
  )}
</div>
```

- [ ] **Step 4: Add styles**

Append near migration styles in `packages/web/src/styles.css`:

```css
.change-result-panel,
.change-history-panel,
.change-history-item {
  border: 1px solid var(--border-soft);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.82);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.04);
}

.change-result-panel,
.change-history-panel {
  padding: 12px;
  margin-bottom: 12px;
}

.compact-card-header {
  margin-bottom: 10px;
}

.change-file-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
  margin-top: 10px;
}

.change-file-grid > div {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.change-file-grid code {
  color: #1e3a5f;
  word-break: break-all;
  font-size: 11px;
}

.change-history-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.change-history-item {
  padding: 10px 12px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.change-history-title,
.change-history-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.change-history-actions {
  justify-content: flex-end;
}

@media (max-width: 900px) {
  .change-file-grid {
    grid-template-columns: 1fr;
  }

  .change-history-item {
    align-items: flex-start;
    flex-direction: column;
  }

  .change-history-actions {
    justify-content: flex-start;
  }
}
```

- [ ] **Step 5: Run web verification**

Run:

```bash
pnpm --filter @ai-platform-manager/web typecheck
pnpm --filter @ai-platform-manager/web build
```

Expected: both commands exit `0`.

- [ ] **Step 6: Commit Task 6**

Run:

```bash
rtk git add packages/web/src/app.tsx packages/web/src/styles.css
rtk git commit -m "Show migration change history" \
  -m "Users need to see recent migration changes, backups, and rollback actions in context, so this embeds the V1 change center into the migration page." \
  -m "Confidence: medium" \
  -m "Scope-risk: moderate" \
  -m "Tested: pnpm --filter @ai-platform-manager/web typecheck; pnpm --filter @ai-platform-manager/web build"
```

---

## Task 7: Document and Verify Change Center

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update README**

Add under “使用说明（功能层）”:

```md
- `变更中心`：迁移执行会生成本机 ChangeRecord，写入前备份到 `~/.agentdeck/backups/<changeId>/`，记录保存到 `~/.agentdeck/changes/<changeId>.json`。迁移页会展示最近变更和 completed 变更的回滚入口。
```

Add under “已知实现说明”:

```md
- 配置变更中心 V1 只接管迁移写入；备份永久保存在本机 `~/.agentdeck/backups`，不会上传或通过 API 返回备份内容。
- Tauri 直连模式暂不支持配置变更中心 V1；当前 V1 覆盖 Web/Electron 的 HTTP 本地服务路径，Tauri 后续需要补 CLI/Rust command parity。
```

- [ ] **Step 2: Run full verification**

Run:

```bash
pnpm typecheck
pnpm test
pnpm build
rtk cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml
```

Expected: all commands exit `0`.

- [ ] **Step 3: Run HTTP smoke verification**

Start the dev server:

```bash
pnpm dev
```

In another shell, run:

```bash
rtk curl -fsS http://localhost:5173/api/changes | node -e 'let s=""; process.stdin.on("data",d=>s+=d); process.stdin.on("end",()=>{const data=JSON.parse(s); if (!Array.isArray(data)) process.exit(1); console.log(JSON.stringify({changes:data.length}, null, 2));})'
```

Expected output shape:

```json
{
  "changes": 0
}
```

The count may be greater than `0` if local changes already exist.

Stop the dev server after verification.

- [ ] **Step 4: Commit Task 7**

Run:

```bash
rtk git add README.md
rtk git commit -m "Document migration change center" \
  -m "Users need to understand where migration backups and change records live, so this documents the V1 change-center behavior and safety boundary." \
  -m "Confidence: high" \
  -m "Scope-risk: narrow" \
  -m "Tested: pnpm typecheck; pnpm test; pnpm build; rtk cargo fmt --check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml; rtk cargo check --manifest-path packages/desktop-tauri/src-tauri/Cargo.toml"
```

---

## Self-Review Checklist

- [ ] `ChangeRecord` and `BackupFileRecord` match `docs/superpowers/specs/2026-05-22-change-center-design.md`.
- [ ] `Core` contains no filesystem access.
- [ ] `Server` writes backups under `~/.agentdeck/backups/<changeId>/`.
- [ ] `Server` writes records under `~/.agentdeck/changes/<changeId>.json`.
- [ ] `POST /changes/migrations/apply` is protected by the existing session-token hook in `buildApp()`.
- [ ] `POST /changes/:id/rollback` is protected by the existing session-token hook in `buildApp()`.
- [ ] APIs never include `valueRaw`.
- [ ] Web migration execution uses governed migration apply for browser HTTP mode.
- [ ] Tauri runtime fails clearly for change-center APIs instead of calling missing commands.
- [ ] Existing `/migrations/plan` remains available for preview.
- [ ] Existing migration preview UI still blocks conflicts before execution.
