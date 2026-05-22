import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BackupFileRecord, ChangeRecord } from "@ai-platform-manager/core";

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

function expectSha256(value: string | undefined) {
  expect(value).toEqual(expect.stringMatching(/^[a-f0-9]{64}$/));
}

describe("ChangeStore", () => {
  beforeEach(async () => {
    rootDir = await mkdtemp(join(tmpdir(), "agentdeck-change-store-"));
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("creates stable change ids for a date", () => {
    const store = new ChangeStore({ rootDir });

    expect(store.createChangeId(new Date("2026-05-22T10:11:12.000Z"))).toMatch(
      /^chg_20260522101112_[a-f0-9-]{8}$/,
    );
  });

  it("writes and reads change records", async () => {
    const store = new ChangeStore({ rootDir });
    const record = createRecord();

    await store.writeRecord(record);

    await expect(store.getRecord(record.id)).resolves.toEqual(record);
  });

  it("writes records through a temp file before replacing the final record", async () => {
    const mkdirMock = vi.fn().mockResolvedValue(undefined);
    const renameMock = vi.fn().mockResolvedValue(undefined);
    const writeFileMock = vi.fn().mockResolvedValue(undefined);

    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => ({
      ...(await importOriginal<typeof import("node:fs/promises")>()),
      mkdir: mkdirMock,
      rename: renameMock,
      writeFile: writeFileMock,
    }));

    try {
      const { ChangeStore: MockedChangeStore } = await import(
        "./change-store.js"
      );
      const store = new MockedChangeStore({ rootDir });
      const record = createRecord({ id: "atomic-overwrite" });
      const finalPath = join(rootDir, "changes", "atomic-overwrite.json");

      await store.writeRecord(record);

      expect(writeFileMock).toHaveBeenCalledTimes(1);
      const [tempPath, content, encoding] = writeFileMock.mock.calls[0] ?? [];
      expect(typeof tempPath).toBe("string");
      expect(dirname(tempPath as string)).toBe(dirname(finalPath));
      expect(tempPath).not.toBe(finalPath);
      expect(content).toBe(`${JSON.stringify(record, null, 2)}\n`);
      expect(encoding).toBe("utf8");
      expect(renameMock).toHaveBeenCalledWith(tempPath, finalPath);
    } finally {
      vi.doUnmock("node:fs/promises");
      vi.resetModules();
    }
  });

  it("lists recent change records newest first", async () => {
    const store = new ChangeStore({ rootDir });
    await store.writeRecord(
      createRecord({ id: "old", createdAt: "2026-05-22T09:00:00.000Z" }),
    );
    await store.writeRecord(
      createRecord({ id: "new", createdAt: "2026-05-22T10:00:00.000Z" }),
    );

    await expect(store.listRecords(10)).resolves.toMatchObject([
      { id: "new" },
      { id: "old" },
    ]);
  });

  it("backs up existing files before writes and dedupes file paths", async () => {
    const store = new ChangeStore({ rootDir });
    const configPath = join(rootDir, "target/config.json");
    await mkdir(dirname(configPath), { recursive: true });
    await writeFile(configPath, "{\"before\":true}", "utf8");

    const backups = await store.backupFiles("chg_existing", [
      configPath,
      configPath,
    ]);

    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatchObject({
      originalPath: configPath,
      existedBefore: true,
    });
    expect(backups[0].backupPath).toContain(
      join(rootDir, "backups", "chg_existing"),
    );
    expect(basename(backups[0].backupPath ?? "")).not.toContain("/");
    await expect(readFile(backups[0].backupPath ?? "", "utf8")).resolves.toBe(
      "{\"before\":true}",
    );
    expectSha256(backups[0].sha256Before);
  });

  it("records newly created files without creating fake backup content", async () => {
    const store = new ChangeStore({ rootDir });
    const newPath = join(rootDir, "new-skill", "SKILL.md");

    const backups = await store.backupFiles("chg_new", [newPath]);

    expect(backups).toEqual<BackupFileRecord[]>([
      {
        originalPath: newPath,
        existedBefore: false,
      },
    ]);
  });

  it("propagates non-missing IO errors instead of recording files as missing", async () => {
    const accessError = Object.assign(new Error("permission denied"), {
      code: "EACCES",
    });
    const accessMock = vi.fn().mockRejectedValue(accessError);
    const mkdirMock = vi.fn().mockResolvedValue(undefined);

    vi.resetModules();
    vi.doMock("node:fs/promises", async (importOriginal) => ({
      ...(await importOriginal<typeof import("node:fs/promises")>()),
      access: accessMock,
      mkdir: mkdirMock,
    }));

    try {
      const { ChangeStore: MockedChangeStore } = await import(
        "./change-store.js"
      );
      const store = new MockedChangeStore({ rootDir });
      const blockedPath = join(rootDir, "blocked", "settings.json");

      await expect(
        store.backupFiles("chg_blocked", [blockedPath]),
      ).rejects.toBe(accessError);
    } finally {
      vi.doUnmock("node:fs/promises");
      vi.resetModules();
    }
  });

  it("adds after hashes for files that exist after changes", async () => {
    const store = new ChangeStore({ rootDir });
    const existingPath = join(rootDir, "settings.json");
    const newPath = join(rootDir, "new-skill", "SKILL.md");
    const missingAfterPath = join(rootDir, "missing-after.txt");
    await writeFile(existingPath, "before", "utf8");
    const backups = await store.backupFiles("chg_after_hashes", [
      existingPath,
      newPath,
      missingAfterPath,
    ]);
    await writeFile(existingPath, "after", "utf8");
    await mkdir(dirname(newPath), { recursive: true });
    await writeFile(newPath, "created", "utf8");

    const marked = await store.markHashesAfter(backups);

    expectSha256(
      marked.find((item) => item.originalPath === existingPath)?.sha256After,
    );
    expectSha256(
      marked.find((item) => item.originalPath === newPath)?.sha256After,
    );
    expect(
      marked.find((item) => item.originalPath === missingAfterPath)?.sha256After,
    ).toBeUndefined();
  });

  it("rolls back existing and newly created files", async () => {
    const store = new ChangeStore({ rootDir });
    const existingPath = join(rootDir, "settings.json");
    const newPath = join(rootDir, "new-skill", "SKILL.md");
    await writeFile(existingPath, "before", "utf8");
    const backups = await store.backupFiles("chg_rollback", [
      existingPath,
      newPath,
    ]);
    await writeFile(existingPath, "after", "utf8");
    await mkdir(dirname(newPath), { recursive: true });
    await writeFile(newPath, "created", "utf8");

    await store.rollbackFiles(backups);

    await expect(readFile(existingPath, "utf8")).resolves.toBe("before");
    await expect(readFile(newPath, "utf8")).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
