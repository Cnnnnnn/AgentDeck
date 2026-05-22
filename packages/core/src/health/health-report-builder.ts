import type {
  ConfigEntry,
  ConfigRef,
  DiagnosticIssue,
  DiagnosticSeverity,
  ExtensionItem,
  HealthReport,
  PlatformDetailSnapshot,
  ResourceGraph,
  ResourceNode,
  ResourceRef,
} from "../types.js";

const LOW_CONFIDENCE_THRESHOLD = 0.9;
const SECRET_PATTERN =
  /(api[-_]?key|access[-_ ]?key|client[-_]?secret|private[-_]?key|authorization|auth[-_]?code|password|passwd|secret|token)/i;
const HIDDEN_SENSITIVE_PREVIEW = "[sensitive-looking value hidden]";

export function buildHealthReport(input: {
  snapshot: PlatformDetailSnapshot;
  graph: ResourceGraph;
}): HealthReport {
  const { snapshot, graph } = input;
  const configByKey = buildConfigLookup(snapshot.config);
  const mcpByReference = buildMcpLookup(snapshot.mcps);
  const graphNodesById = new Map(
    graph.nodes.map((node) => [node.id, node] as const),
  );
  const orphanNodeIdsBySkillId = new Map<string, string[]>();

  for (const warning of graph.warnings) {
    if (warning.code !== "unresolved_owner_mcp") {
      continue;
    }

    for (const nodeId of warning.nodeIds) {
      const node = graphNodesById.get(nodeId);
      if (!node || node.kind !== "skill") {
        continue;
      }

      const nodeIds = orphanNodeIdsBySkillId.get(node.name) ?? [];
      nodeIds.push(nodeId);
      orphanNodeIdsBySkillId.set(node.name, nodeIds);
    }
  }

  const issues: DiagnosticIssue[] = [];

  for (const item of [...snapshot.plugins, ...snapshot.mcps, ...snapshot.skills]) {
    for (const requirement of item.configRequirements ?? []) {
      if (requirement.category !== "manual_required") {
        continue;
      }

      if (hasMatchingConfig(configByKey, requirement.key)) {
        continue;
      }

      issues.push({
        id: `missing_required_config:${item.kind}:${item.id}:${normalizeText(requirement.key)}`,
        severity: "blocker",
        category: "missing_required_config",
        title: `Missing required config ${requirement.key}`,
        description: `${item.name} requires ${requirement.key} before it can run correctly.`,
        resourceRefs: [toItemRef(item)],
        configRefs: [
          createExpectedConfigRef(snapshot, requirement.key),
        ],
        evidence: [requirement.key],
        actions: [
          {
            type: "copy_env_snippet",
            label: `Add ${requirement.key} to config`,
            configKey: requirement.key,
            snippet: `${requirement.key}=`,
          },
        ],
      });
    }
  }

  for (const skill of snapshot.skills) {
    const ownerKey = normalizeText(skill.ownerMcp);
    if (ownerKey.length === 0 || mcpByReference.has(ownerKey)) {
      continue;
    }

    const graphNodeIds = orphanNodeIdsBySkillId.get(skill.id)
      ?? orphanNodeIdsBySkillId.get(skill.name)
      ?? [];

    issues.push({
      id: `unresolved_owner:${skill.id}`,
      severity: "warning",
      category: "unresolved_owner",
      title: `Owner MCP missing for ${skill.name}`,
      description: `${skill.name} declares owner MCP ${skill.ownerMcp} but the MCP was not found in this platform snapshot.`,
      resourceRefs: [toItemRef(skill)],
      configRefs: [],
      evidence: [skill.ownerMcp ?? ""].filter(Boolean),
      actions: [
        {
          type: "open_graph_focus",
          label: `Inspect ${skill.name} in graph`,
          graphNodeIds,
        },
      ],
    });
  }

  for (const warning of graph.warnings) {
    if (warning.code !== "duplicate_resource") {
      continue;
    }

    issues.push({
      id: `duplicate_resource:${warning.nodeIds.join("|")}`,
      severity: "warning",
      category: "duplicate_resource",
      title: "Duplicate resources detected",
      description: warning.message,
      resourceRefs: warning.nodeIds
        .map((nodeId) => graphNodesById.get(nodeId))
        .filter((node): node is ResourceNode => Boolean(node))
        .map(toNodeRef),
      configRefs: [],
      evidence: [...warning.nodeIds],
      actions: [
        {
          type: "open_graph_focus",
          label: "Review duplicate resources",
          graphNodeIds: [...warning.nodeIds],
        },
      ],
    });
  }

  const lowConfidenceEdges = graph.edges.filter(
    (edge) =>
      edge.confidence < LOW_CONFIDENCE_THRESHOLD && edge.type !== "duplicates",
  );
  if (lowConfidenceEdges.length > 0) {
    const graphNodeIds = unique(
      lowConfidenceEdges.flatMap((edge) => [edge.from, edge.to]),
    );

    issues.push({
      id: `unresolved_owner:low_confidence:${graphNodeIds.join("|")}`,
      severity: "warning",
      category: "unresolved_owner",
      title: "Low-confidence resource mappings need review",
      description: "Some graph relationships were inferred with low confidence and may not be active or accurate.",
      resourceRefs: graphNodeIds
        .map((nodeId) => graphNodesById.get(nodeId))
        .filter((node): node is ResourceNode => Boolean(node))
        .map(toNodeRef),
      configRefs: [],
      evidence: lowConfidenceEdges.map(
        (edge) => `mapping=${edge.type}:${edge.from}->${edge.to};confidence=${edge.confidence}`,
      ),
      actions: [
        {
          type: "open_graph_focus",
          label: "Inspect low-confidence mappings",
          graphNodeIds,
        },
      ],
    });
  }

  for (const entry of snapshot.config) {
    if (entry.isSecret || !looksLikeSecret(entry)) {
      continue;
    }

    issues.push({
      id: `secret_exposure:${entry.originFile}:${normalizeText(entry.key)}`,
      severity: "warning",
      category: "secret_exposure",
      title: `Sensitive-looking config stored as plain text: ${entry.key}`,
      description: `${entry.key} looks like a secret-bearing value but is currently marked as non-secret.`,
      resourceRefs: [
        {
          id: `config:${entry.originFile}:${entry.key}`,
          kind: "config",
          name: entry.key,
          location: entry.originFile,
        },
      ],
      configRefs: [toSafeConfigRef(entry)],
      evidence: [
        `key=${entry.key}`,
        `originFile=${entry.originFile}`,
      ],
      actions: [
        {
          type: "view_config",
          label: `Review ${entry.key}`,
          configKey: entry.key,
        },
      ],
    });
  }

  const ownedSkillIdsByMcpId = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    if (edge.type !== "owns") {
      continue;
    }

    const fromNode = graphNodesById.get(edge.from);
    const toNode = graphNodesById.get(edge.to);
    if (!fromNode || !toNode || fromNode.kind !== "mcp" || toNode.kind !== "skill") {
      continue;
    }

    const skillIds = ownedSkillIdsByMcpId.get(fromNode.name) ?? new Set<string>();
    skillIds.add(toNode.name);
    ownedSkillIdsByMcpId.set(fromNode.name, skillIds);
  }

  for (const mcp of snapshot.mcps) {
    const skillIds = ownedSkillIdsByMcpId.get(mcp.id)
      ?? ownedSkillIdsByMcpId.get(mcp.name);
    if (!skillIds || skillIds.size === 0) {
      continue;
    }

    const ownedSkills = snapshot.skills.filter(
      (skill) => skillIds.has(skill.id) || skillIds.has(skill.name),
    );

    issues.push({
      id: `migration_conflict:${mcp.id}`,
      severity: "suggestion",
      category: "migration_conflict",
      title: `${mcp.name} has related skills to migrate together`,
      description: `${mcp.name} owns ${ownedSkills.length} skill(s), so migration planning should review them together.`,
      resourceRefs: [toItemRef(mcp), ...ownedSkills.map(toItemRef)],
      configRefs: [],
      evidence: ownedSkills.map((skill) => skill.id),
      actions: [
        {
          type: "open_migration_preview",
          label: `Preview ${mcp.name} migration`,
          resourceId: mcp.id,
        },
      ],
    });
  }

  for (const skill of snapshot.skills) {
    const requirements = (skill.configRequirements ?? []).filter(
      (requirement) => requirement.category === "manual_required",
    );
    if (requirements.length === 0) {
      continue;
    }

    const allPresent = requirements.every((requirement) =>
      hasMatchingConfig(configByKey, requirement.key),
    );
    if (!allPresent) {
      continue;
    }

    const ownerMcp = resolveOwnerMcp(skill, snapshot.mcps, mcpByReference);
    issues.push({
      id: `healthy_dependency:${skill.id}`,
      severity: "healthy",
      category: "healthy_dependency",
      title: `${skill.name} is ready`,
      description: `${skill.name} has all required manual config values available.`,
      resourceRefs: ownerMcp
        ? [toItemRef(skill), toItemRef(ownerMcp)]
        : [toItemRef(skill)],
      configRefs: requirements.flatMap((requirement) =>
        getConfigRefs(configByKey, requirement.key),
      ),
      evidence: requirements.map((requirement) => requirement.key),
      actions: ownerMcp
        ? [
          {
            type: "view_resource",
            label: `View ${ownerMcp.name}`,
            resourceId: ownerMcp.id,
          },
        ]
        : [],
    });
  }

  const sortedIssues = [...issues].sort(compareIssues);
  const summary = buildSummary(sortedIssues);

  return {
    platformId: snapshot.platform.id,
    generatedAt: snapshot.generatedAt || graph.generatedAt,
    summary,
    issues: sortedIssues,
  };
}

function buildConfigLookup(config: ConfigEntry[]): Map<string, ConfigEntry[]> {
  const configByKey = new Map<string, ConfigEntry[]>();

  for (const entry of config) {
    const normalizedKey = normalizeText(entry.key);
    const existing = configByKey.get(normalizedKey) ?? [];
    existing.push(entry);
    configByKey.set(normalizedKey, existing);
  }

  return configByKey;
}

function buildMcpLookup(mcps: ExtensionItem[]): Map<string, ExtensionItem> {
  const mcpByReference = new Map<string, ExtensionItem>();

  for (const mcp of mcps) {
    for (const value of [mcp.id, mcp.name, mcp.rawConfigRef, mcp.pluginKey]) {
      const normalized = normalizeText(value);
      if (normalized.length === 0 || mcpByReference.has(normalized)) {
        continue;
      }

      mcpByReference.set(normalized, mcp);
    }
  }

  return mcpByReference;
}

function hasMatchingConfig(
  configByKey: Map<string, ConfigEntry[]>,
  key: string,
): boolean {
  return (configByKey.get(normalizeText(key)) ?? []).length > 0;
}

function getConfigRefs(
  configByKey: Map<string, ConfigEntry[]>,
  key: string,
): ConfigRef[] {
  return (configByKey.get(normalizeText(key)) ?? []).map(toSafeConfigRef);
}

function createExpectedConfigRef(
  snapshot: PlatformDetailSnapshot,
  key: string,
): ConfigRef {
  return {
    key,
    originFile: snapshot.platform.configLocations[0] ?? "unknown",
    isSecret: SECRET_PATTERN.test(key),
    valuePreview: "",
  };
}

function toItemRef(item: ExtensionItem): ResourceRef {
  return {
    id: `${item.kind}:${item.id}`,
    kind: item.kind,
    name: item.name,
    location: item.location,
  };
}

function toNodeRef(node: ResourceNode): ResourceRef {
  return {
    id: node.id,
    kind: node.kind,
    name: node.name,
    location: node.location,
  };
}

function toConfigRef(entry: ConfigEntry): ConfigRef {
  return {
    key: entry.key,
    originFile: entry.originFile,
    isSecret: entry.isSecret,
    valuePreview: entry.valuePreview,
  };
}

function toSafeConfigRef(entry: ConfigEntry): ConfigRef {
  if (entry.isSecret || !looksLikeSecret(entry)) {
    return toConfigRef(entry);
  }

  return {
    key: entry.key,
    originFile: entry.originFile,
    isSecret: entry.isSecret,
    valuePreview: HIDDEN_SENSITIVE_PREVIEW,
  };
}

function looksLikeSecret(entry: ConfigEntry): boolean {
  return SECRET_PATTERN.test(entry.key) || SECRET_PATTERN.test(entry.valuePreview);
}

function resolveOwnerMcp(
  skill: ExtensionItem,
  mcps: ExtensionItem[],
  mcpByReference: Map<string, ExtensionItem>,
): ExtensionItem | undefined {
  const ownerKey = normalizeText(skill.ownerMcp);
  if (ownerKey.length === 0) {
    return undefined;
  }

  return mcpByReference.get(ownerKey) ?? mcps.find(
    (mcp) => normalizeText(mcp.id) === ownerKey || normalizeText(mcp.name) === ownerKey,
  );
}

function buildSummary(issues: DiagnosticIssue[]) {
  const blockerCount = countSeverity(issues, "blocker");
  const warningCount = countSeverity(issues, "warning");
  const suggestionCount = countSeverity(issues, "suggestion");
  const healthyCount = countSeverity(issues, "healthy");

  return {
    score: clampScore(
      100 - blockerCount * 20 - warningCount * 8 - suggestionCount * 2,
    ),
    blockerCount,
    warningCount,
    suggestionCount,
    healthyCount,
  };
}

function countSeverity(
  issues: DiagnosticIssue[],
  severity: DiagnosticSeverity,
): number {
  return issues.filter((issue) => issue.severity === severity).length;
}

function clampScore(score: number): number {
  return Math.max(0, Math.min(100, score));
}

function compareIssues(left: DiagnosticIssue, right: DiagnosticIssue): number {
  const severityOrder = severityRank(left.severity) - severityRank(right.severity);
  if (severityOrder !== 0) {
    return severityOrder;
  }

  const categoryOrder = left.category.localeCompare(right.category);
  if (categoryOrder !== 0) {
    return categoryOrder;
  }

  return left.id.localeCompare(right.id);
}

function severityRank(severity: DiagnosticSeverity): number {
  switch (severity) {
    case "blocker":
      return 0;
    case "warning":
      return 1;
    case "suggestion":
      return 2;
    case "healthy":
      return 3;
  }
}

function normalizeText(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}
