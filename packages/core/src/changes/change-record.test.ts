import { describe, expect, it } from "vitest";

import type { ChangeRecord, ChangeResource } from "../types.js";
import { canRollbackChange, getChangeResourceKey } from "./change-record.js";

function createChange(overrides: Partial<ChangeRecord> = {}): ChangeRecord {
  return {
    id: "change-1",
    type: "migration",
    status: "completed",
    createdAt: "2026-05-22T00:00:00.000Z",
    completedAt: "2026-05-22T00:01:00.000Z",
    sourcePlatform: "cursor",
    targetPlatform: "codex",
    resources: [],
    plannedFiles: {
      create: [],
      modify: [],
    },
    changedFiles: [],
    backupFiles: [
      {
        originalPath: "/tmp/SKILL.md",
        backupPath: "/tmp/backups/SKILL.md",
        existedBefore: true,
      },
    ],
    ...overrides,
  };
}

describe("canRollbackChange", () => {
  it("allows rollback for completed changes with backups", () => {
    expect(canRollbackChange(createChange())).toBe(true);
  });

  it("rejects completed changes without backups", () => {
    expect(canRollbackChange(createChange({ backupFiles: [] }))).toBe(false);
  });

  it("rejects changes that are not completed", () => {
    expect(canRollbackChange(createChange({ status: "pending" }))).toBe(false);
    expect(canRollbackChange(createChange({ status: "failed" }))).toBe(false);
    expect(canRollbackChange(createChange({ status: "rolled_back" }))).toBe(
      false,
    );
  });
});

describe("getChangeResourceKey", () => {
  it("returns a stable key from resource kind and id", () => {
    const resource: ChangeResource = {
      kind: "skill",
      id: "summarize",
      name: "Summarize",
    };

    expect(getChangeResourceKey(resource)).toBe("skill:summarize");
  });

  it("supports mcp resources", () => {
    expect(getChangeResourceKey({ kind: "mcp", id: "filesystem" })).toBe(
      "mcp:filesystem",
    );
  });
});
