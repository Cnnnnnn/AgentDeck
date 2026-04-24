import type {
  ApplyPlan,
  ApplyResult,
  BuildMigrationPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformResourceStats,
} from "../types.js";

export interface BuildApplyPlanInput {
  itemName: string;
  kind: ExtensionKind;
}

export interface PlatformAdapter {
  id: string;
  detect(): Promise<Platform>;
  getOverview(): Promise<Platform>;
  listItems(kind: ExtensionKind): Promise<ExtensionItem[]>;
  getConfig(): Promise<ConfigEntry[]>;
  getResourceStats(): Promise<PlatformResourceStats>;
  buildApplyPlan(input: BuildApplyPlanInput): Promise<ApplyPlan>;
  apply(plan: ApplyPlan): Promise<ApplyResult>;
  buildMigrationPlan(input: BuildMigrationPlanInput): Promise<MigrationPlan>;
  migrate(input: BuildMigrationPlanInput): Promise<MigrationResult>;
}
