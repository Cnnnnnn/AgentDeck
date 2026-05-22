import Fastify from "fastify";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  buildAcceptanceReport,
  type AcceptanceReport,
  type ChangeRecord,
  type GovernedMigrationApplyRequest,
  type GovernedMigrationApplyResult,
  type PlatformManager,
} from "@ai-platform-manager/core";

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
    backupFiles: [
      {
        originalPath: path,
        backupPath,
        existedBefore: true,
      },
    ],
  };
}

function createFailedChange(path: string, backupPath: string): ChangeRecord {
  const record = createCompletedChange(path, backupPath);
  delete record.completedAt;

  return {
    ...record,
    status: "failed",
    failedAt: "2026-05-22T10:02:00.000Z",
    error: "migration failed",
  };
}

function createAcceptanceReport(
  evidencePath: string,
  generatedAt = "2026-05-22T10:02:00.000Z",
) {
  return buildAcceptanceReport(
    [
      {
        id: "target-resource:demo-skill",
        kind: "target_resource_detected",
        status: "passed",
        title: "Target skill detected",
        description: "Demo Skill is discoverable in the target platform.",
        evidence: [evidencePath],
        remediation: [
          {
            type: "open_target_resource",
            label: "Open Demo Skill",
            resourceId: "demo-skill",
          },
        ],
      },
    ],
    new Date(generatedAt),
  );
}

function createApplyPlatformManager(
  changedPath: string,
): Pick<PlatformManager, "buildMigrationPlan" | "migrate"> {
  return {
    async buildMigrationPlan() {
      return {
        sourcePlatform: "cursor",
        targetPlatform: "codex",
        kind: "skill",
        itemId: "demo-skill",
        itemName: "Demo Skill",
        operationType: "migrate_skill",
        filesToCreate: [],
        filesToModify: [changedPath],
        conflicts: [],
        warnings: [],
      };
    },
    async migrate() {
      await writeFile(changedPath, "after", "utf8");

      return {
        success: true,
        summary: "migrated Demo Skill",
        changedFiles: [changedPath],
      };
    },
  };
}

interface TestAcceptanceService {
  runAcceptance(record: ChangeRecord): Promise<AcceptanceReport>;
}

function buildChangeTestApp(
  options: {
    store?: ChangeStore;
    platformManager?: Partial<PlatformManager>;
    acceptanceService?: TestAcceptanceService;
  } = {},
) {
  const app = Fastify();
  const store = options.store ?? new ChangeStore({ rootDir });

  registerChangeRoutes(app, {
    platformManager: (options.platformManager ?? {}) as PlatformManager,
    changeStore: store,
    acceptanceService: options.acceptanceService,
  });

  return { app, store };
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
    const { app } = buildChangeTestApp({ store });

    const listResponse = await app.inject({
      method: "GET",
      url: "/changes?limit=5",
    });
    expect(listResponse.statusCode).toBe(200);
    expect(listResponse.json()).toMatchObject([{ id: "chg_route" }]);

    const detailResponse = await app.inject({
      method: "GET",
      url: "/changes/chg_route",
    });
    expect(detailResponse.statusCode).toBe(200);
    expect(detailResponse.json()).toMatchObject({
      id: "chg_route",
      status: "completed",
    });
  });

  it("returns 404 for unknown changes", async () => {
    const { app } = buildChangeTestApp();

    const response = await app.inject({
      method: "GET",
      url: "/changes/missing",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ message: "Unknown change: missing" });
  });

  it("returns acceptance reports for completed changes", async () => {
    const store = new ChangeStore({ rootDir });
    const acceptance = createAcceptanceReport("/tmp/demo");
    await store.writeRecord({
      ...createCompletedChange("/tmp/demo", "/tmp/backup"),
      acceptance,
    });
    const { app } = buildChangeTestApp({ store });

    const response = await app.inject({
      method: "GET",
      url: "/changes/chg_route/acceptance",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(acceptance);
  });

  it("returns 404 for unknown or missing acceptance reports", async () => {
    const { app, store } = buildChangeTestApp();

    const unknownResponse = await app.inject({
      method: "GET",
      url: "/changes/missing/acceptance",
    });

    expect(unknownResponse.statusCode).toBe(404);
    expect(unknownResponse.json()).toEqual({
      message: "Unknown change: missing",
    });

    await store.writeRecord(createCompletedChange("/tmp/demo", "/tmp/backup"));

    const missingReportResponse = await app.inject({
      method: "GET",
      url: "/changes/chg_route/acceptance",
    });

    expect(missingReportResponse.statusCode).toBe(404);
    expect(missingReportResponse.json()).toEqual({
      message: "Change chg_route has no acceptance report.",
    });
  });

  it("reruns acceptance for completed changes and persists the report", async () => {
    const store = new ChangeStore({ rootDir });
    const oldAcceptance = createAcceptanceReport(
      "/tmp/old-demo",
      "2026-05-22T10:02:00.000Z",
    );
    const acceptance = createAcceptanceReport(
      "/tmp/new-demo",
      "2026-05-22T10:03:00.000Z",
    );
    let receivedRecord: ChangeRecord | undefined;
    const acceptanceService: TestAcceptanceService = {
      async runAcceptance(record) {
        receivedRecord = record;

        return acceptance;
      },
    };
    await store.writeRecord({
      ...createCompletedChange("/tmp/demo", "/tmp/backup"),
      acceptance: oldAcceptance,
    });
    const { app } = buildChangeTestApp({ store, acceptanceService });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/acceptance/run",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(acceptance);
    expect(receivedRecord).toMatchObject({
      id: "chg_route",
      status: "completed",
      acceptance: oldAcceptance,
    });
    await expect(store.getRecord("chg_route")).resolves.toMatchObject({
      id: "chg_route",
      acceptance,
    });
  });

  it("persists a warning report when rerun acceptance execution fails", async () => {
    const store = new ChangeStore({ rootDir });
    const acceptanceService: TestAcceptanceService = {
      async runAcceptance() {
        throw new Error("acceptance scanner unavailable");
      },
    };
    await store.writeRecord(createCompletedChange("/tmp/demo", "/tmp/backup"));
    const { app } = buildChangeTestApp({ store, acceptanceService });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/acceptance/run",
    });
    const body = response.json<AcceptanceReport>();

    expect(response.statusCode).toBe(200);
    expect(body).toMatchObject({
      status: "warning",
      generatedAt: expect.any(String),
      summary: {
        passed: 0,
        warning: 1,
        failed: 0,
        skipped: 0,
        total: 1,
      },
      checks: [
        expect.objectContaining({
          id: "acceptance-execution:chg_route",
          kind: "target_resource_detected",
          status: "warning",
          title: "验收执行未完成",
          description: "迁移写入已完成，但验收扫描执行失败。",
          evidence: [expect.stringContaining("acceptance scanner unavailable")],
          remediation: [{ type: "rerun_acceptance", label: "重新验收" }],
        }),
      ],
    });
    await expect(store.getRecord("chg_route")).resolves.toMatchObject({
      id: "chg_route",
      status: "completed",
      acceptance: body,
    });
  });

  it("does not overwrite concurrent status changes after acceptance completes", async () => {
    const store = new ChangeStore({ rootDir });
    const oldAcceptance = createAcceptanceReport(
      "/tmp/old-demo",
      "2026-05-22T10:02:00.000Z",
    );
    const acceptance = createAcceptanceReport(
      "/tmp/new-demo",
      "2026-05-22T10:03:00.000Z",
    );
    const acceptanceService: TestAcceptanceService = {
      async runAcceptance(record) {
        await store.writeRecord({
          ...record,
          status: "rolled_back",
          rolledBackAt: "2026-05-22T10:04:00.000Z",
        });

        return acceptance;
      },
    };
    await store.writeRecord({
      ...createCompletedChange("/tmp/demo", "/tmp/backup"),
      acceptance: oldAcceptance,
    });
    const { app } = buildChangeTestApp({ store, acceptanceService });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/acceptance/run",
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      message: "Change chg_route is not completed.",
    });
    await expect(store.getRecord("chg_route")).resolves.toMatchObject({
      id: "chg_route",
      status: "rolled_back",
      rolledBackAt: "2026-05-22T10:04:00.000Z",
      acceptance: oldAcceptance,
    });
  });

  it("rejects acceptance reruns for non-completed changes", async () => {
    const store = new ChangeStore({ rootDir });
    let runCalled = false;
    const acceptanceService: TestAcceptanceService = {
      async runAcceptance() {
        runCalled = true;

        return createAcceptanceReport("/tmp/demo");
      },
    };
    await store.writeRecord(createFailedChange("/tmp/demo", "/tmp/backup"));
    const { app } = buildChangeTestApp({ store, acceptanceService });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/acceptance/run",
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      message: "Change chg_route is not completed.",
    });
    expect(runCalled).toBe(false);
  });

  it("returns 404 for unknown acceptance reruns", async () => {
    const acceptanceService: TestAcceptanceService = {
      async runAcceptance() {
        return createAcceptanceReport("/tmp/demo");
      },
    };
    const { app } = buildChangeTestApp({ acceptanceService });

    const response = await app.inject({
      method: "POST",
      url: "/changes/missing/acceptance/run",
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ message: "Unknown change: missing" });
  });

  it("returns 503 when rerunning acceptance without a service", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord(createCompletedChange("/tmp/demo", "/tmp/backup"));
    const { app } = buildChangeTestApp({ store });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/acceptance/run",
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      message: "Acceptance service is not available.",
    });
  });

  it("applies governed migration requests", async () => {
    const changedPath = join(rootDir, "settings.json");
    await writeFile(changedPath, "before", "utf8");
    const { app } = buildChangeTestApp({
      platformManager: createApplyPlatformManager(changedPath),
    });
    const payload: GovernedMigrationApplyRequest = {
      requests: [
        {
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill",
          itemId: "demo-skill",
        },
      ],
    };

    const response = await app.inject({
      method: "POST",
      url: "/changes/migrations/apply",
      payload,
    });
    const body = response.json<GovernedMigrationApplyResult>();

    expect(response.statusCode).toBe(200);
    expect(body.change).toMatchObject({
      status: "completed",
      sourcePlatform: "cursor",
      targetPlatform: "codex",
      changedFiles: [changedPath],
    });
    expect(body.results).toEqual([
      {
        success: true,
        summary: "migrated Demo Skill",
        changedFiles: [changedPath],
      },
    ]);
  });

  it("returns 400 for invalid governed migration requests", async () => {
    const { app } = buildChangeTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/changes/migrations/apply",
      payload: { requests: [] },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      message: "Request body must include a non-empty requests array.",
    });
  });

  it("rolls back completed changes", async () => {
    const store = new ChangeStore({ rootDir });
    const targetPath = join(rootDir, "settings.json");
    const backupPath = join(rootDir, "backup.json");
    await writeFile(targetPath, "after", "utf8");
    await writeFile(backupPath, "before", "utf8");
    await store.writeRecord(createCompletedChange(targetPath, backupPath));
    const { app } = buildChangeTestApp({ store });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/rollback",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      id: "chg_route",
      status: "rolled_back",
      rolledBackAt: expect.any(String),
    });
    await expect(readFile(targetPath, "utf8")).resolves.toBe("before");
  });

  it("rejects rollback for failed changes", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord({
      ...createCompletedChange("/tmp/demo", "/tmp/backup"),
      status: "failed",
      backupFiles: [],
    });
    const { app } = buildChangeTestApp({ store });

    const response = await app.inject({
      method: "POST",
      url: "/changes/chg_route/rollback",
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      message: "Change chg_route cannot be rolled back.",
    });
  });
});
