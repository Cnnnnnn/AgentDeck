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
