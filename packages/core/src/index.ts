export type {
  AcceptanceCheck,
  AcceptanceCheckKind,
  AcceptanceRemediationAction,
  AcceptanceRemediationActionType,
  AcceptanceReport,
  AcceptanceReportSummary,
  AcceptanceStatus,
  ApplyPlan,
  ApplyResult,
  BackupFileRecord,
  BuildMigrationPlanInput,
  BuildResourceGraphInput,
  ChangeRecord,
  ChangeResource,
  ChangeStatus,
  ConfigEntry,
  ConfigRef,
  ConfigRevealRequest,
  ConfigRevealResult,
  DiagnosticCategory,
  DiagnosticIssue,
  DiagnosticSeverity,
  ExtensionItem,
  ExtensionKind,
  HealthReport,
  HealthReportSummary,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  Platform,
  PlatformDetailSnapshot,
  PlatformResourceStats,
  PlatformStatus,
  RemediationAction,
  RemediationActionType,
  ResourceCount,
  ResourceEdge,
  ResourceEdgeReason,
  ResourceEdgeType,
  ResourceGraph,
  ResourceGraphStats,
  ResourceGraphWarning,
  ResourceNode,
  ResourceNodeMetadata,
  ResourceNodeKind,
  ResourceRef,
  SkillConfigRequirement,
} from "./types.js";
export type {
  BuildApplyPlanInput,
} from "./contracts/platform-adapter.js";
export type { PlatformAdapter } from "./contracts/platform-adapter.js";
export { buildHealthReport } from "./health/health-report-builder.js";
export { buildResourceGraph } from "./graph/resource-graph-builder.js";
export {
  buildAcceptanceReport,
  getAcceptanceReportStatus,
  summarizeAcceptanceChecks,
} from "./acceptance/acceptance-report.js";
export {
  canRollbackChange,
  getChangeResourceKey,
} from "./changes/change-record.js";
export { maskSecret } from "./masking/mask-secret.js";
export { PlatformManager } from "./platforms/platform-manager.js";
