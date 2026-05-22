import type { ChangeRecord, ChangeResource } from "../types.js";

export function canRollbackChange(record: ChangeRecord): boolean {
  return record.status === "completed" && record.backupFiles.length > 0;
}

export function getChangeResourceKey(resource: ChangeResource): string {
  return `${resource.kind}:${resource.id}`;
}
