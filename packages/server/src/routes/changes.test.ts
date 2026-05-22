import Fastify from "fastify";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type {
  ChangeRecord,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  PlatformManager,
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

function buildChangeTestApp(
  options: {
    store?: ChangeStore;
    platformManager?: Partial<PlatformManager>;
  } = {},
) {
  const app = Fastify();
  const store = options.store ?? new ChangeStore({ rootDir });

  registerChangeRoutes(app, {
    platformManager: (options.platformManager ?? {}) as PlatformManager,
    changeStore: store,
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
