import type {
  DiagnosticIssue,
  ExtensionItem,
  HealthReport,
} from "@ai-platform-manager/core";

type ResourceIdentity = Pick<ExtensionItem, "id" | "kind" | "name">;

function getHealthResourceLookupKeys(
  resourceRef: DiagnosticIssue["resourceRefs"][number],
  platformId: string,
) {
  const parts = resourceRef.id.split(":");
  const isGraphNodeRef = parts[0] === resourceRef.kind && parts.length >= 3;
  const graphNodePlatformId = isGraphNodeRef ? parts[1] : null;
  const keys = new Set([
    resourceRef.id,
    `${resourceRef.kind}:${resourceRef.id}`,
  ]);

  if (graphNodePlatformId && graphNodePlatformId !== platformId) {
    return keys;
  }

  keys.add(`${resourceRef.kind}:${resourceRef.name}`);

  if (parts[0] === resourceRef.kind && parts.length >= 2) {
    const rawItemRef = parts.slice(1).join(":");
    keys.add(`${resourceRef.kind}:${rawItemRef}`);

    if (isGraphNodeRef) {
      try {
        const graphRawId = decodeURIComponent(parts.slice(2).join(":"));
        keys.add(`${resourceRef.kind}:${graphRawId}`);
      } catch {
        // Keep only stable platform-qualified keys when a graph id has malformed escapes.
      }
    }
  }

  return keys;
}

function getMigrationResourceLookupKeys(resource: ResourceIdentity) {
  return new Set([
    `${resource.kind}:${resource.id}`,
    `${resource.kind}:${resource.name}`,
  ]);
}

export function buildHealthIssuesByResourceKey(report: HealthReport | null) {
  const next = new Map<string, DiagnosticIssue[]>();
  const platformId = report?.platformId;

  if (!platformId) {
    return next;
  }

  for (const issue of report.issues) {
    for (const resourceRef of issue.resourceRefs) {
      for (const key of getHealthResourceLookupKeys(resourceRef, platformId)) {
        const issues = next.get(key) ?? [];
        issues.push(issue);
        next.set(key, issues);
      }
    }
  }

  return next;
}

export function findHealthIssuesForResources(
  healthIssuesByResourceKey: ReadonlyMap<string, readonly DiagnosticIssue[]>,
  resources: readonly ResourceIdentity[],
) {
  const issues = new Map<string, DiagnosticIssue>();

  for (const resource of resources) {
    for (const key of getMigrationResourceLookupKeys(resource)) {
      for (const issue of healthIssuesByResourceKey.get(key) ?? []) {
        issues.set(issue.id, issue);
      }
    }
  }

  return [...issues.values()];
}
