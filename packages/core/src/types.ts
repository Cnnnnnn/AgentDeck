export type PlatformStatus =
  | "installed"
  | "not_installed"
  | "partial_supported"
  | "unsupported";

export type ExtensionKind = "skill" | "mcp" | "plugin";

export interface SkillConfigRequirement {
  key: string;
  category: "manual_required" | "automatic" | "optional";
}

export interface ResourceCount {
  enabled: number;
  discoverable: number;
}

export interface PlatformResourceStats {
  skills: ResourceCount;
  mcps: ResourceCount;
  plugins: ResourceCount;
}

export type ResourceNodeKind =
  | "platform"
  | "global_scope"
  | "plugin"
  | "mcp"
  | "skill"
  | "config"
  | "secret";

export type ResourceEdgeType =
  | "contains"
  | "owns"
  | "requires_config"
  | "uses_config"
  | "declares"
  | "duplicates"
  | "migrates_with"
  | "conflicts_with";

export type ResourceEdgeReason =
  | "platform_inventory"
  | "path_containment"
  | "raw_config_ref"
  | "explicit_owner_mcp"
  | "config_requirement"
  | "config_hint"
  | "name_heuristic"
  | "duplicate_signature";

export interface ResourceNodeMetadata {
  installEvidenceCount?: number;
  configLocationCount?: number;
  ownerMcp?: string | null;
  pluginKey?: string | null;
  configHintCount?: number;
  valuePreview?: string;
  valueSource?: string;
  originFile?: string;
  isSecret?: boolean;
  secretType?: string | null;
}

export interface ResourceNode {
  id: string;
  kind: ResourceNodeKind;
  name: string;
  platformId: string;
  source: string;
  location?: string;
  enabled?: boolean;
  status?: PlatformStatus;
  rawRef?: string;
  description?: string;
  configRequirements?: SkillConfigRequirement[];
  metadata?: ResourceNodeMetadata;
}

export interface ResourceEdge {
  id: string;
  from: string;
  to: string;
  type: ResourceEdgeType;
  confidence: number;
  reason: ResourceEdgeReason;
  evidence: string[];
}

export interface ResourceGraphStats {
  platformCount: number;
  pluginCount: number;
  mcpCount: number;
  skillCount: number;
  configCount: number;
  secretCount: number;
  totalNodeCount: number;
  totalEdgeCount: number;
  totalWarningCount: number;
  duplicateNodeCount: number;
  duplicateEdgeCount: number;
  duplicateGroupCount: number;
  unresolvedSkillCount: number;
  lowConfidenceEdgeCount: number;
}

export interface ResourceGraphWarning {
  code:
    | "unresolved_owner_mcp"
    | "low_confidence_mapping"
    | "duplicate_resource"
    | "secret_raw_value_removed";
  message: string;
  nodeIds: string[];
}

export interface ResourceGraph {
  platformId: string;
  generatedAt: string;
  nodes: ResourceNode[];
  edges: ResourceEdge[];
  warnings: ResourceGraphWarning[];
  stats: ResourceGraphStats;
}

export interface BuildResourceGraphInput {
  platform: Platform;
  skills: ExtensionItem[];
  mcps: ExtensionItem[];
  plugins: ExtensionItem[];
  config: ConfigEntry[];
  stats?: PlatformResourceStats;
  generatedAt: string;
}

export interface Platform {
  id: string;
  name: string;
  status: PlatformStatus;
  installEvidence: string[];
  configLocations: string[];
  supportedCapabilities: Array<"skills" | "mcps" | "plugins" | "config" | "apply">;
}

export interface ExtensionItem {
  id: string;
  kind: ExtensionKind;
  name: string;
  description?: string;
  ownerMcp?: string;
  pluginKey?: string;
  source: string;
  location: string;
  enabled: boolean;
  rawConfigRef?: string;
  configHints?: string[];
  configRequirements?: SkillConfigRequirement[];
}

export interface ConfigEntry {
  key: string;
  valuePreview: string;
  valueRaw?: string;
  valueSource: string;
  isSecret: boolean;
  secretType?: string;
  originFile: string;
}

export interface ConfigRevealRequest {
  key: string;
  originFile: string;
}

export interface ConfigRevealResult {
  key: string;
  originFile: string;
  valueRaw: string;
}

export interface ApplyPlan {
  targetPlatform: string;
  operationType: "install_skill" | "install_mcp" | "set_env";
  filesToCreate: string[];
  filesToModify: string[];
  envToAdd: Array<{ key: string; valuePreview: string }>;
  conflicts: string[];
  warnings: string[];
}

export interface ApplyResult {
  success: boolean;
  summary: string;
  changedFiles: string[];
}

export interface MigrationRequest {
  sourcePlatform: string;
  targetPlatform: string;
  kind: ExtensionKind;
  itemId: string;
}

export interface BuildMigrationPlanInput {
  sourcePlatform: string;
  item: ExtensionItem;
}

export interface MigrationPlan {
  sourcePlatform: string;
  targetPlatform: string;
  kind: ExtensionKind;
  itemId: string;
  itemName: string;
  operationType: "migrate_skill" | "migrate_mcp";
  filesToCreate: string[];
  filesToModify: string[];
  conflicts: string[];
  warnings: string[];
}

export interface MigrationResult {
  success: boolean;
  summary: string;
  changedFiles: string[];
}
