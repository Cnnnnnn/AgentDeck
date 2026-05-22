import { describe, expect, it } from "vitest";
import type {
  DiagnosticIssue,
  ExtensionItem,
  HealthReport,
} from "@ai-platform-manager/core";

import {
  buildHealthIssuesByResourceKey,
  findHealthIssuesForResources,
} from "../src/lib/health-issue-index.js";

function createIssue(
  id: string,
  resourceRef: DiagnosticIssue["resourceRefs"][number],
): DiagnosticIssue {
  return {
    id,
    severity: "warning",
    category: "unresolved_owner",
    title: id,
    description: id,
    resourceRefs: [resourceRef],
    configRefs: [],
    evidence: [],
    actions: [],
  };
}

function createReport(issues: DiagnosticIssue[]): HealthReport {
  return {
    platformId: "cursor",
    generatedAt: "2026-05-22T10:00:00.000Z",
    summary: {
      score: 90,
      blockerCount: 0,
      warningCount: issues.length,
      suggestionCount: 0,
      healthyCount: 0,
    },
    issues,
  };
}

function createResource(
  kind: ExtensionItem["kind"],
  id: string,
  name = id,
): Pick<ExtensionItem, "id" | "kind" | "name"> {
  return {
    id,
    kind,
    name,
  };
}

describe("health issue resource indexing", () => {
  it("matches current-platform graph node ids to raw resource ids", () => {
    const issue = createIssue("cursor-skill-warning", {
      id: `skill:cursor:${encodeURIComponent("shared-tool")}`,
      kind: "skill",
      name: "shared-tool",
    });
    const lookup = buildHealthIssuesByResourceKey(createReport([issue]));

    expect(
      findHealthIssuesForResources(lookup, [
        createResource("skill", "shared-tool"),
      ]).map((item) => item.id),
    ).toEqual(["cursor-skill-warning"]);
  });

  it("does not match graph node ids from another platform", () => {
    const issue = createIssue("codex-skill-warning", {
      id: `skill:codex:${encodeURIComponent("shared-tool")}`,
      kind: "skill",
      name: "shared-tool",
    });
    const lookup = buildHealthIssuesByResourceKey(createReport([issue]));

    expect(
      findHealthIssuesForResources(lookup, [
        createResource("skill", "shared-tool"),
      ]),
    ).toEqual([]);
  });

  it("keeps same-name resources separated by kind", () => {
    const issue = createIssue("skill-warning", {
      id: "skill:shared-tool",
      kind: "skill",
      name: "shared-tool",
    });
    const lookup = buildHealthIssuesByResourceKey(createReport([issue]));

    expect(
      findHealthIssuesForResources(lookup, [
        createResource("mcp", "mcp-shared", "shared-tool"),
      ]),
    ).toEqual([]);
  });
});
