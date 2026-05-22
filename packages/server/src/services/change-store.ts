import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";

import type { BackupFileRecord, ChangeRecord } from "@ai-platform-manager/core";

interface ChangeStoreOptions {
  rootDir?: string;
}

interface NodeErrorWithCode extends Error {
  code?: string;
}

const DEFAULT_AGENTDECK_DIR = ".agentdeck";

function sanitizePathSegment(value: string): string {
  const sanitized = value.replace(/[^a-zA-Z0-9._-]+/g, "_");
  return sanitized.length > 0 ? sanitized : "_";
}

function getSafeBackupName(filePath: string) {
  const withoutLeadingSeparators = filePath.replace(/^[/\\]+/, "");
  const safePath = sanitizePathSegment(withoutLeadingSeparators);
  const pathHash = createHash("sha256")
    .update(filePath)
    .digest("hex")
    .slice(0, 12);
  return `${safePath}_${pathHash}`;
}

async function pathExists(filePath: string) {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch (error) {
    if ((error as NodeErrorWithCode).code === "ENOENT") {
      return false;
    }

    throw error;
  }
}

function getTempRecordPath(recordPath: string, changeId: string) {
  const safeChangeId = sanitizePathSegment(changeId);
  const suffix = randomUUID().slice(0, 8);
  return join(
    dirname(recordPath),
    `.${safeChangeId}.${process.pid}.${suffix}.tmp`,
  );
}

async function writeRecordAtomically(
  recordPath: string,
  changeId: string,
  content: string,
) {
  const tempPath = getTempRecordPath(recordPath, changeId);

  await writeFile(tempPath, content, "utf8");

  try {
    await rename(tempPath, recordPath);
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

async function hashFile(filePath: string) {
  const content = await readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

export class ChangeStore {
  readonly rootDir: string;
  private readonly backupsDir: string;
  private readonly changesDir: string;

  constructor(options: ChangeStoreOptions = {}) {
    this.rootDir = options.rootDir ?? join(homedir(), DEFAULT_AGENTDECK_DIR);
    this.backupsDir = join(this.rootDir, "backups");
    this.changesDir = join(this.rootDir, "changes");
  }

  createChangeId(date = new Date()): string {
    const timestamp = date.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
    return `chg_${timestamp}_${randomUUID().slice(0, 8)}`;
  }

  async writeRecord(record: ChangeRecord): Promise<void> {
    await mkdir(this.changesDir, { recursive: true });
    await writeRecordAtomically(
      this.getRecordPath(record.id),
      record.id,
      `${JSON.stringify(record, null, 2)}\n`,
    );
  }

  async getRecord(changeId: string): Promise<ChangeRecord> {
    const content = await readFile(this.getRecordPath(changeId), "utf8");
    return JSON.parse(content) as ChangeRecord;
  }

  async listRecords(limit = 20): Promise<ChangeRecord[]> {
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

  async backupFiles(
    changeId: string,
    filePaths: string[],
  ): Promise<BackupFileRecord[]> {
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

  async markHashesAfter(
    records: BackupFileRecord[],
  ): Promise<BackupFileRecord[]> {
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

  async rollbackFiles(records: BackupFileRecord[]): Promise<void> {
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
    const recordPath = join(
      this.changesDir,
      `${sanitizePathSegment(changeId)}.json`,
    );
    const relativePath = relative(this.changesDir, recordPath);

    if (relativePath.startsWith("..") || relativePath === "") {
      throw new Error(`Invalid change id: ${changeId}`);
    }

    return recordPath;
  }
}
