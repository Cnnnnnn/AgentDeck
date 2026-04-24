import type {
  BuildResourceGraphInput,
  ConfigEntry,
  ExtensionItem,
  ResourceEdge,
  ResourceEdgeReason,
  ResourceEdgeType,
  ResourceGraph,
  ResourceGraphStats,
  ResourceGraphWarning,
  ResourceNode,
  ResourceNodeKind,
} from "../types.js";

type ExtensionNodeRecord = {
  item: ExtensionItem;
  node: ResourceNode;
  duplicateSignature: string;
};

type ConfigNodeRecord = {
  entry: ConfigEntry;
  node: ResourceNode;
  normalizedKey: string;
};

const LOW_CONFIDENCE_THRESHOLD = 0.9;

export function buildResourceGraph(
  input: BuildResourceGraphInput,
): ResourceGraph {
  const warnings: ResourceGraphWarning[] = [];
  const nodes: ResourceNode[] = [];
  const edges: ResourceEdge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();

  const platformNode: ResourceNode = {
    id: `platform:${input.platform.id}`,
    kind: "platform",
    name: input.platform.name,
    platformId: input.platform.id,
    source: "platform",
    status: input.platform.status,
    metadata: {
      installEvidenceCount: input.platform.installEvidence.length,
      configLocationCount: input.platform.configLocations.length,
    },
  };

  addNode(nodes, nodeIds, platformNode);

  const pluginRecords = input.plugins.map((item) =>
    createExtensionRecord(input.platform.id, item),
  );
  const mcpRecords = input.mcps.map((item) =>
    createExtensionRecord(input.platform.id, item),
  );
  const skillRecords = input.skills.map((item) =>
    createExtensionRecord(input.platform.id, item),
  );
  const extensionRecords = [...pluginRecords, ...mcpRecords, ...skillRecords];
  const configRecords = input.config.map((entry) =>
    createConfigRecord(input.platform.id, entry),
  );

  for (const record of [...extensionRecords, ...configRecords]) {
    addNode(nodes, nodeIds, record.node);
    addEdge(
      edges,
      edgeIds,
      createEdge({
        from: platformNode.id,
        to: record.node.id,
        type: "contains",
        reason: "platform_inventory",
        confidence: 1,
        evidence: [record.node.location ?? record.node.rawRef ?? record.node.name],
      }),
    );
  }

  const mcpByReference = new Map<string, ExtensionNodeRecord>();
  for (const record of mcpRecords) {
    for (const key of [
      record.item.id,
      record.item.name,
      record.item.rawConfigRef,
      record.item.pluginKey,
    ]) {
      const normalizedKey = normalizeText(key);
      if (normalizedKey.length > 0) {
        mcpByReference.set(normalizedKey, record);
      }
    }
  }

  for (const skillRecord of skillRecords) {
    const ownerMcp = normalizeText(skillRecord.item.ownerMcp);
    if (ownerMcp.length === 0) {
      continue;
    }

    const ownerRecord = mcpByReference.get(ownerMcp);
    if (!ownerRecord) {
      warnings.push({
        code: "unresolved_owner_mcp",
        message: `Unable to resolve owner MCP "${skillRecord.item.ownerMcp}" for skill "${skillRecord.item.id}".`,
        nodeIds: [skillRecord.node.id],
      });
      continue;
    }

    addEdge(
      edges,
      edgeIds,
      createEdge({
        from: ownerRecord.node.id,
        to: skillRecord.node.id,
        type: "owns",
        reason: "explicit_owner_mcp",
        confidence: 1,
        evidence: [skillRecord.item.ownerMcp!],
      }),
    );
    addEdge(
      edges,
      edgeIds,
      createEdge({
        from: ownerRecord.node.id,
        to: skillRecord.node.id,
        type: "migrates_with",
        reason: "explicit_owner_mcp",
        confidence: 1,
        evidence: [skillRecord.item.ownerMcp!],
      }),
    );
  }

  const configByNormalizedKey = new Map<string, ConfigNodeRecord[]>();
  for (const record of configRecords) {
    const list = configByNormalizedKey.get(record.normalizedKey) ?? [];
    list.push(record);
    configByNormalizedKey.set(record.normalizedKey, list);

    if (record.entry.valueRaw) {
      warnings.push({
        code: "secret_raw_value_removed",
        message: `Removed raw config value for "${record.entry.key}" from graph output.`,
        nodeIds: [record.node.id],
      });
    }
  }

  for (const record of extensionRecords) {
    connectConfigEdgesForExtension(
      record,
      configByNormalizedKey,
      edges,
      edgeIds,
    );
  }

  for (const pluginRecord of pluginRecords) {
    const pluginRoot = getContainerRoot(pluginRecord.item.location);

    for (const childRecord of extensionRecords) {
      if (childRecord.node.id === pluginRecord.node.id) {
        continue;
      }

      if (isContainedPath(pluginRoot, childRecord.item.location)) {
        addEdge(
          edges,
          edgeIds,
          createEdge({
            from: pluginRecord.node.id,
            to: childRecord.node.id,
            type: "contains",
            reason: "path_containment",
            confidence: 0.9,
            evidence: [childRecord.item.location],
          }),
        );
        continue;
      }

      if (matchesPluginRef(childRecord.item.rawConfigRef, pluginRecord.item)) {
        addEdge(
          edges,
          edgeIds,
          createEdge({
            from: pluginRecord.node.id,
            to: childRecord.node.id,
            type: "contains",
            reason: "raw_config_ref",
            confidence: 1,
            evidence: [childRecord.item.rawConfigRef!],
          }),
        );
      }
    }
  }

  const duplicateGroups = new Map<string, ResourceNode[]>();
  for (const record of extensionRecords) {
    const group = duplicateGroups.get(record.duplicateSignature) ?? [];
    group.push(record.node);
    duplicateGroups.set(record.duplicateSignature, group);
  }

  for (const [signature, group] of duplicateGroups) {
    if (group.length < 2) {
      continue;
    }

    const sortedGroup = [...group].sort((left, right) =>
      left.id.localeCompare(right.id),
    );

    for (let index = 0; index < sortedGroup.length - 1; index += 1) {
      addEdge(
        edges,
        edgeIds,
        createEdge({
          from: sortedGroup[index]!.id,
          to: sortedGroup[index + 1]!.id,
          type: "duplicates",
          reason: "duplicate_signature",
          confidence: 0.8,
          evidence: [signature],
        }),
      );
    }

    warnings.push({
      code: "duplicate_resource",
      message: `Duplicate resources detected for signature "${signature}".`,
      nodeIds: sortedGroup.map((node) => node.id),
    });
  }

  const graphNodes = [...nodes].sort((left, right) => left.id.localeCompare(right.id));
  const graphEdges = [...edges].sort((left, right) => left.id.localeCompare(right.id));
  const graphWarnings = [...warnings].sort((left, right) => {
    const codeOrder = left.code.localeCompare(right.code);
    if (codeOrder !== 0) {
      return codeOrder;
    }

    const messageOrder = left.message.localeCompare(right.message);
    if (messageOrder !== 0) {
      return messageOrder;
    }

    return left.nodeIds.join("|").localeCompare(right.nodeIds.join("|"));
  });

  return {
    platformId: input.platform.id,
    generatedAt: input.generatedAt,
    nodes: graphNodes,
    edges: graphEdges,
    warnings: graphWarnings,
    stats: computeStats(graphNodes, graphEdges, graphWarnings),
  };
}

function createExtensionRecord(
  platformId: string,
  item: ExtensionItem,
): ExtensionNodeRecord {
  return {
    item,
    duplicateSignature: createDuplicateSignature(item),
    node: {
      id: makeNodeId(item.kind, platformId, item.id),
      kind: item.kind,
      name: item.name,
      platformId,
      source: item.source,
      location: item.location,
      enabled: item.enabled,
      rawRef: item.rawConfigRef ?? item.pluginKey ?? item.id,
      description: item.description,
      configRequirements: item.configRequirements,
      metadata: compactMetadata({
        ownerMcp: item.kind === "skill" ? item.ownerMcp ?? null : undefined,
        pluginKey: item.kind === "plugin" ? item.pluginKey ?? undefined : undefined,
        configHintCount: item.configHints?.length,
      }),
    },
  };
}

function createConfigRecord(
  platformId: string,
  entry: ConfigEntry,
): ConfigNodeRecord {
  const rawId = `${entry.originFile}:${entry.key}`;
  const kind: ResourceNodeKind = entry.isSecret ? "secret" : "config";

  return {
    entry,
    normalizedKey: normalizeText(entry.key),
    node: {
      id: makeNodeId(kind, platformId, rawId),
      kind,
      name: entry.key,
      platformId,
      source: "config",
      location: entry.originFile,
      rawRef: rawId,
      metadata: compactMetadata({
        valuePreview: entry.valuePreview,
        valueSource: entry.valueSource,
        originFile: entry.originFile,
        isSecret: entry.isSecret,
        secretType: entry.secretType ?? null,
      }),
    },
  };
}

function connectConfigEdgesForExtension(
  record: ExtensionNodeRecord,
  configByNormalizedKey: Map<string, ConfigNodeRecord[]>,
  edges: ResourceEdge[],
  edgeIds: Set<string>,
): void {
  const exactConfigIds = new Set<string>();

  for (const configRecord of findConfigRecords(
    configByNormalizedKey,
    record.item.rawConfigRef,
  )) {
    exactConfigIds.add(configRecord.node.id);
    addEdge(
      edges,
      edgeIds,
      createEdge({
        from: record.node.id,
        to: configRecord.node.id,
        type: "uses_config",
        reason: "raw_config_ref",
        confidence: 1,
        evidence: [record.item.rawConfigRef!],
      }),
    );
  }

  for (const requirement of record.item.configRequirements ?? []) {
    for (const configRecord of findConfigRecords(
      configByNormalizedKey,
      requirement.key,
    )) {
      addEdge(
        edges,
        edgeIds,
        createEdge({
          from: record.node.id,
          to: configRecord.node.id,
          type: "requires_config",
          reason: "config_requirement",
          confidence: 1,
          evidence: [requirement.key],
        }),
      );
    }
  }

  for (const hint of record.item.configHints ?? []) {
    for (const configRecord of findConfigRecords(configByNormalizedKey, hint)) {
      if (exactConfigIds.has(configRecord.node.id)) {
        continue;
      }

      addEdge(
        edges,
        edgeIds,
        createEdge({
          from: record.node.id,
          to: configRecord.node.id,
          type: "uses_config",
          reason: "config_hint",
          confidence: 0.85,
          evidence: [hint],
        }),
      );
    }
  }
}

function createDuplicateSignature(item: ExtensionItem): string {
  const basename = normalizeText(getBasename(item.location));
  const parentContext = normalizeText(getParentContext(item.location));
  const ownerMcp = normalizeText(item.ownerMcp) || "none";
  const pluginKey = normalizeText(item.pluginKey) || "none";
  const descriptionHash = item.description
    ? hashText(normalizeText(item.description))
    : "none";

  return [
    item.kind,
    normalizeText(item.name),
    normalizeText(item.source),
    basename || "none",
    parentContext || "none",
    ownerMcp,
    pluginKey,
    descriptionHash,
  ].join("|");
}

function createEdge(input: {
  from: string;
  to: string;
  type: ResourceEdgeType;
  reason: ResourceEdgeReason;
  confidence: number;
  evidence: string[];
}): ResourceEdge {
  return {
    id: `${input.type}:${input.from}->${input.to}:${input.reason}`,
    from: input.from,
    to: input.to,
    type: input.type,
    confidence: input.confidence,
    reason: input.reason,
    evidence: input.evidence,
  };
}

function addNode(nodes: ResourceNode[], ids: Set<string>, node: ResourceNode): void {
  if (ids.has(node.id)) {
    return;
  }

  ids.add(node.id);
  nodes.push(node);
}

function addEdge(edges: ResourceEdge[], ids: Set<string>, edge: ResourceEdge): void {
  if (ids.has(edge.id)) {
    return;
  }

  ids.add(edge.id);
  edges.push(edge);
}

function makeNodeId(
  kind: ResourceNodeKind,
  platformId: string,
  rawId: string,
): string {
  return `${kind}:${platformId}:${encodeURIComponent(rawId)}`;
}

function normalizeText(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizePath(value: string): string {
  return value.replace(/\\/g, "/");
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, "");
}

function getContainerRoot(location: string): string {
  const normalized = normalizePath(location);
  const lastSlashIndex = normalized.lastIndexOf("/");

  if (lastSlashIndex <= 0) {
    return normalized;
  }

  return normalized.slice(0, lastSlashIndex);
}

function isContainedPath(containerRoot: string, location: string): boolean {
  const normalizedRoot = stripTrailingSlash(normalizePath(containerRoot));
  const normalizedLocation = normalizePath(location);

  return normalizedLocation.startsWith(`${normalizedRoot}/`);
}

function matchesPluginRef(
  rawConfigRef: string | undefined,
  plugin: ExtensionItem,
): boolean {
  const normalizedRef = normalizeText(rawConfigRef);
  if (normalizedRef.length === 0) {
    return false;
  }

  return [
    plugin.pluginKey,
    plugin.id,
    plugin.name,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => normalizeText(value))
    .includes(normalizedRef);
}

function getBasename(location: string): string {
  const normalized = normalizePath(location);
  const segments = normalized.split("/").filter(Boolean);
  return segments.at(-1) ?? normalized;
}

function getParentContext(location: string): string {
  const normalized = normalizePath(location);
  const segments = normalized.split("/").filter(Boolean);
  return segments.slice(-3, -1).join(" ");
}

function hashText(value: string): string {
  let hash = 5381;

  for (const character of value) {
    hash = ((hash << 5) + hash + character.charCodeAt(0)) >>> 0;
  }

  return hash.toString(36);
}

function findConfigRecords(
  configByNormalizedKey: Map<string, ConfigNodeRecord[]>,
  key: string | undefined,
): ConfigNodeRecord[] {
  const normalizedKey = normalizeText(key);
  if (normalizedKey.length === 0) {
    return [];
  }

  return configByNormalizedKey.get(normalizedKey) ?? [];
}

function compactMetadata<T extends Record<string, unknown>>(
  metadata: T,
): T | undefined {
  const entries = Object.entries(metadata).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(entries) as T;
}

function computeStats(
  nodes: ResourceNode[],
  edges: ResourceEdge[],
  warnings: ResourceGraphWarning[],
): ResourceGraphStats {
  const duplicateNodeIds = new Set(
    warnings
      .filter((warning) => warning.code === "duplicate_resource")
      .flatMap((warning) => warning.nodeIds),
  );

  return {
    platformCount: countNodes(nodes, "platform"),
    pluginCount: countNodes(nodes, "plugin"),
    mcpCount: countNodes(nodes, "mcp"),
    skillCount: countNodes(nodes, "skill"),
    configCount: countNodes(nodes, "config"),
    secretCount: countNodes(nodes, "secret"),
    totalNodeCount: nodes.length,
    totalEdgeCount: edges.length,
    totalWarningCount: warnings.length,
    duplicateNodeCount: duplicateNodeIds.size,
    duplicateEdgeCount: edges.filter((edge) => edge.type === "duplicates").length,
    duplicateGroupCount: warnings.filter(
      (warning) => warning.code === "duplicate_resource",
    ).length,
    unresolvedSkillCount: warnings.filter(
      (warning) => warning.code === "unresolved_owner_mcp",
    ).length,
    lowConfidenceEdgeCount: edges.filter(
      (edge) => edge.confidence < LOW_CONFIDENCE_THRESHOLD,
    ).length,
  };
}

function countNodes(nodes: ResourceNode[], kind: ResourceNodeKind): number {
  return nodes.filter((node) => node.kind === kind).length;
}
