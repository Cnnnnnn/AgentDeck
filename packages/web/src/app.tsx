import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AcceptanceReport,
  AcceptanceStatus,
  ChangeRecord,
  ConfigEntry,
  DiagnosticIssue,
  ExtensionItem,
  ExtensionKind,
  GovernedMigrationApplyResult,
  HealthReport,
  MigrationPlan,
  MigrationRequest,
  Platform,
  PlatformDetailSnapshot,
  PlatformResourceStats,
  RemediationAction,
  ResourceGraph,
  SkillConfigRequirement,
} from "@ai-platform-manager/core";

import { HealthCenter } from "./components/health-center";
import { PlatformList } from "./components/platform-list";
import { ResourceGraphFocus } from "./components/resource-graph-focus";
import {
  buildHealthIssuesByResourceKey,
  findHealthIssuesForResources,
} from "./lib/health-issue-index";
import {
  applyGovernedMigration,
  buildMigrationPlan,
  getItems,
  getPlatformHealth,
  getPlatformSnapshot,
  getPlatforms,
  getResourceGraph,
  listChanges,
  revealConfigValue,
  rollbackChange,
  runChangeAcceptance,
} from "./lib/api";

interface SkillGroup {
  label: string;
  kind: "mcp" | "global-mcp" | "plugin" | "package" | "global" | "standalone" | "unresolved";
  mcpId?: string;
  ownerMcp?: string;
  pluginName?: string;
  packageName?: string;
  items: ExtensionItem[];
  unresolvedOwner?: boolean;
}

interface SecretEntryView {
  entry: ConfigEntry;
  ownerLabel: string;
  scopeLabel: "MCP" | "技能" | "平台";
}

interface ToastState {
  id: number;
  type: "success" | "error";
  message: string;
}

interface SkillManualRequirementSummary {
  requirements: SkillConfigRequirement[];
  configuredCount: number;
  sourceByKey: Record<string, "config" | "environment" | "mixed" | null>;
}

interface MigrationTargetItemsSnapshot {
  skills: ExtensionItem[];
  mcps: ExtensionItem[];
  plugins: ExtensionItem[];
}

type ViewSection = "health" | "graph" | "plugins" | "mcps" | "skills" | "settings" | "secrets" | "migration";
type MigrationKind = ExtensionKind;

const RELATED_RESOURCE_PREVIEW_LIMIT = 5;
const PLATFORM_DETAILS_CACHE_TTL_MS = 15_000;

const EMPTY_MANUAL_REQUIREMENT_SUMMARY: SkillManualRequirementSummary = {
  requirements: [],
  configuredCount: 0,
  sourceByKey: {},
};

const SKILL_SOURCE_HINT_BY_PLATFORM: Record<string, string> = {
  cursor: "来源：~/.cursor/skills（递归）",
  codex: "来源：~/.codex/skills + 插件缓存 skills（递归）",
  "global-skills": "来源：~/.agents/skills（全局共享）",
  "claude-code": "来源：~/.claude/skills（递归）",
  workbuddy: "来源：~/.workbuddy/skills（递归）",
};

const GLOBAL_SKILLS_PLATFORM_ID = "global-skills";

function formatCountMeta(enabled: number, discoverable: number, unit: string) {
  if (discoverable <= enabled) {
    return `${enabled} ${unit}`;
  }

  return `${enabled}/${discoverable} 已启用/可发现`;
}

const SKILL_MCP_RULES: Array<{
  matchKeywords: string[];
  preferredMcpKeywords: string[];
}> = [
  {
    matchKeywords: ["gitnexus"],
    preferredMcpKeywords: ["gitnexus"],
  },
  {
    matchKeywords: ["skynet-plan-and-gen-fast", "plan-gen-fast", "fast/gen commands"],
    preferredMcpKeywords: ["skynet-plan-and-gen-fast"],
  },
  {
    matchKeywords: [
      "via skynet-base cli",
      "using skynet-base cli",
      "skill-google",
      "skill-jira",
      "skill-log",
      "skill-seatalk",
      "skill-confluence",
      "skynet-cli",
      "skynet-diagnose",
      "measurement",
      "skynet-base",
    ],
    preferredMcpKeywords: ["skynet-base"],
  },
  {
    matchKeywords: ["skynet fe", "fe-", "banking fe workflow"],
    preferredMcpKeywords: ["skynet-bank-fe-flow", "banking fe mcp"],
  },
  {
    matchKeywords: ["banking fe mcp"],
    preferredMcpKeywords: ["banking fe mcp"],
  },
];

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeConfigToken(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, "_")
    .replace(/^_+/u, "")
    .replace(/_+$/u, "");
}

function splitConfigToken(value: string) {
  return normalizeConfigToken(value)
    .split("_")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

const GENERIC_REQUIREMENT_SEGMENTS = new Set([
  "API",
  "KEY",
  "TOKEN",
  "SECRET",
  "PASSWORD",
  "PASSWD",
  "CLIENT",
  "CLIENTID",
  "CLIENTSECRET",
  "ID",
  "USER",
  "EMAIL",
  "AUTH",
  "AUTHCODE",
  "ACCOUNT",
  "OPENAPI",
  "BASE",
  "URL",
  "HOST",
  "PORT",
  "REGION",
  "HTTP",
  "HTTPS",
  "MCP",
  "SERVER",
  "SERVERS",
  "ENV",
  "HEADERS",
]);

const SECRET_HINT_SEGMENTS = new Set([
  "TOKEN",
  "APIKEY",
  "KEY",
  "SECRET",
  "PASSWORD",
  "PASSWD",
  "AUTH",
  "AUTHCODE",
  "PRIVATE",
  "ACCESS",
  "CREDENTIAL",
]);

const SECRET_ENTRY_SEGMENTS = new Set([
  "TOKEN",
  "APIKEY",
  "KEY",
  "SECRET",
  "PASSWORD",
  "PASSWD",
  "AUTH",
  "AUTHORIZATION",
  "PRIVATE",
  "ACCESS",
  "CREDENTIAL",
]);

const SKILL_SUITE_RULES = [
  {
    packageName: "react-spec-driven",
    idPrefixes: ["bank-react-sdd-"],
    pathMarkers: ["/react-spec-driven/"],
  },
] as const;

function getHintAliasMatchedEntries(normalizedHint: string, config: ConfigEntry[]) {
  const hintSegments = splitConfigToken(normalizedHint);
  if (hintSegments.length === 0) {
    return [];
  }

  const ownerSegments = hintSegments.filter((segment) => !GENERIC_REQUIREMENT_SEGMENTS.has(segment));
  const hintLooksSecret = hintSegments.some((segment) => SECRET_HINT_SEGMENTS.has(segment));

  if (!hintLooksSecret || ownerSegments.length === 0) {
    return [];
  }

  return config.filter((entry) => {
    const entrySegments = splitConfigToken(entry.key);
    if (entrySegments.length === 0) {
      return false;
    }

    if (!ownerSegments.every((segment) => entrySegments.includes(segment))) {
      return false;
    }

    return entrySegments.some((segment) => SECRET_ENTRY_SEGMENTS.has(segment));
  });
}

function getHintMatchedEntries(hint: string, config: ConfigEntry[]) {
  const normalizedHint = normalizeConfigToken(hint);

  if (!normalizedHint) {
    return [];
  }

  const pattern = new RegExp(`(^|_)${escapeRegExp(normalizedHint)}(_|$)`);
  const directMatches = config.filter((entry) => pattern.test(normalizeConfigToken(entry.key)));

  if (directMatches.length > 0) {
    return directMatches;
  }

  return getHintAliasMatchedEntries(normalizedHint, config);
}

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/giu, " ")
    .trim();
}

function includesKeyword(value: string, keyword: string) {
  const normalizedValue = normalizeText(value);
  const normalizedKeyword = normalizeText(keyword);

  return normalizedKeyword.length > 0 && normalizedValue.includes(normalizedKeyword);
}

function findMcpByKeyword(mcps: ExtensionItem[], keyword: string) {
  return mcps.find((mcp) => includesKeyword(mcp.name, keyword)) ?? null;
}

function isHintConfigured(hint: string, config: ConfigEntry[]) {
  return getHintMatchedEntries(hint, config).length > 0;
}

function getHintConfiguredSource(
  hint: string,
  config: ConfigEntry[],
): "config" | "environment" | "mixed" | null {
  const matchedEntries = getHintMatchedEntries(hint, config);

  if (matchedEntries.length === 0) {
    return null;
  }

  const hasEnvironmentSource = matchedEntries.some((entry) => entry.valueSource === "environment");
  const hasConfigSource = matchedEntries.some((entry) => entry.valueSource !== "environment");

  if (hasEnvironmentSource && hasConfigSource) {
    return "mixed";
  }

  return hasEnvironmentSource ? "environment" : "config";
}

function resolveSkillPreferredMcp(skill: ExtensionItem, mcps: ExtensionItem[]) {
  const skillText = [
    skill.id,
    skill.name,
    skill.description ?? "",
    skill.location,
  ]
    .join(" ")
    .toLowerCase();

  for (const rule of SKILL_MCP_RULES) {
    if (!rule.matchKeywords.some((keyword) => skillText.includes(keyword))) {
      continue;
    }

    for (const keyword of rule.preferredMcpKeywords) {
      const matchedMcp = findMcpByKeyword(mcps, keyword);
      if (matchedMcp) {
        return matchedMcp.id;
      }
    }
  }

  return null;
}

function resolveSkillByConfigHints(
  skill: ExtensionItem,
  mcps: ExtensionItem[],
  config: ConfigEntry[],
) {
  if (!skill.configHints || skill.configHints.length === 0) {
    return null;
  }

  const matched = mcps.filter((mcp) => {
    const rawConfigRef = mcp.rawConfigRef;
    if (!rawConfigRef) {
      return false;
    }

    const mcpConfig = config.filter((entry) => entry.key.startsWith(rawConfigRef));
    return skill.configHints!.some((hint) => isHintConfigured(hint, mcpConfig));
  });

  return matched.length === 1 ? matched[0].id : null;
}

function resolveSkillByExplicitMcpName(skill: ExtensionItem, mcps: ExtensionItem[]) {
  const skillText = normalizeText(
    [skill.id, skill.name, skill.description ?? "", skill.location].join(" "),
  );

  const matched = mcps.filter((mcp) => {
    const mcpName = normalizeText(mcp.name);
    return mcpName.length >= 4 && skillText.includes(mcpName);
  });

  return matched.length === 1 ? matched[0].id : null;
}

function resolveSkillMcpStrict(
  skill: ExtensionItem,
  mcps: ExtensionItem[],
  config: ConfigEntry[],
) {
  const byHints = resolveSkillByConfigHints(skill, mcps, config);
  if (byHints) {
    return byHints;
  }

  const byExplicitName = resolveSkillByExplicitMcpName(skill, mcps);
  if (byExplicitName) {
    return byExplicitName;
  }

  return resolveSkillPreferredMcp(skill, mcps);
}

function resolveSkillByOwnerMcp(skill: ExtensionItem, mcps: ExtensionItem[]) {
  const ownerMcp = skill.ownerMcp?.trim();
  if (!ownerMcp) {
    return null;
  }

  const normalizedOwner = normalizeText(ownerMcp);
  if (!normalizedOwner) {
    return null;
  }

  const matched = mcps.filter((mcp) => {
    const normalizedId = normalizeText(mcp.id);
    const normalizedName = normalizeText(mcp.name);

    return (
      normalizedId === normalizedOwner ||
      normalizedName === normalizedOwner ||
      normalizedId.includes(normalizedOwner) ||
      normalizedOwner.includes(normalizedId) ||
      normalizedName.includes(normalizedOwner) ||
      normalizedOwner.includes(normalizedName)
    );
  });

  return matched.length === 1 ? matched[0].id : null;
}

function normalizeGroupIdentifier(value: string) {
  return normalizeText(value).replace(/\s+/gu, "-");
}

function isGlobalSharedSkill(skill: ExtensionItem) {
  return skill.location.includes("/.agents/skills/");
}

function getSkillPackageName(skill: ExtensionItem, packageNames: ReadonlySet<string>) {
  const skillId = skill.id.toLowerCase();
  const skillName = skill.name.toLowerCase();
  const location = skill.location.toLowerCase();

  for (const rule of SKILL_SUITE_RULES) {
    if (
      rule.idPrefixes.some((prefix) => skillId.startsWith(prefix) || skillName.startsWith(prefix)) ||
      rule.pathMarkers.some((marker) => location.includes(marker))
    ) {
      return rule.packageName;
    }
  }

  const [parentSegment] = skill.id.split("/");
  if (!parentSegment || parentSegment === skill.id) {
    return packageNames.has(skill.id) ? skill.id : null;
  }

  return parentSegment;
}

function getPathSegmentsAfterMarker(location: string, marker: string) {
  const lowerLocation = location.toLowerCase();
  const markerIndex = lowerLocation.indexOf(marker);

  if (markerIndex === -1) {
    return null;
  }

  return location
    .slice(markerIndex + marker.length)
    .split(/[\\/]/u)
    .filter((segment) => segment.length > 0);
}

function getSkillPluginGroup(skill: ExtensionItem) {
  const codexSegments = getPathSegmentsAfterMarker(skill.location, "/.codex/plugins/cache/");
  if (codexSegments) {
    const pluginName = codexSegments[1] ?? codexSegments[0] ?? null;
    return pluginName
      ? {
          label: `Codex 插件：${pluginName}`,
          pluginName,
        }
      : null;
  }

  const workBuddySegments = getPathSegmentsAfterMarker(
    skill.location,
    "/.workbuddy/plugins/marketplaces/",
  );
  if (workBuddySegments) {
    const marketplaceName = workBuddySegments[0];
    const pluginKind = workBuddySegments[1];
    const pluginName = workBuddySegments[2];

    if (
      marketplaceName &&
      pluginName &&
      (pluginKind === "plugins" || pluginKind === "external_plugins")
    ) {
      return {
        label: `WorkBuddy 插件：${pluginName}`,
        pluginName: `${pluginName}@${marketplaceName}`,
      };
    }
  }

  const cursorSegments = getPathSegmentsAfterMarker(skill.location, "/.cursor/extensions/");
  if (cursorSegments?.[0]) {
    return {
      label: `Cursor 扩展：${cursorSegments[0]}`,
      pluginName: cursorSegments[0],
    };
  }

  return null;
}

function buildSkillGroups(
  skills: ExtensionItem[],
  mcps: ExtensionItem[],
  config: ConfigEntry[],
): SkillGroup[] {
  const groups = mcps.map((mcp) => ({
    label: mcp.name,
    kind: "mcp" as const,
    mcpId: mcp.id,
    items: [] as ExtensionItem[],
  }));

  const genericGroup: SkillGroup = {
    label: "通用技能",
    kind: "standalone",
    items: [],
  };
  const globalGroup: SkillGroup = {
    label: "全局共享技能",
    kind: "global",
    items: [],
  };
  const unresolvedOwnerGroups = new Map<string, SkillGroup>();
  const globalOwnerGroups = new Map<string, SkillGroup>();
  const pluginGroups = new Map<string, SkillGroup>();
  const packageGroups = new Map<string, SkillGroup>();
  const packageNames = new Set(
    skills
      .map((skill) => skill.id.split("/")[0])
      .filter((packageName, index, values): packageName is string =>
        Boolean(packageName) && values.filter((value) => value === packageName).length > 1,
      ),
  );

  for (const skill of skills) {
    const ownerBoundMcp = resolveSkillByOwnerMcp(skill, mcps);
    if (ownerBoundMcp) {
      const ownerGroup = groups.find((group) => group.mcpId === ownerBoundMcp);
      if (ownerGroup) {
        ownerGroup.items.push(skill);
        continue;
      }
    }

    if (skill.ownerMcp?.trim()) {
      const ownerKey = normalizeGroupIdentifier(skill.ownerMcp);

      if (isGlobalSharedSkill(skill)) {
        const globalOwnerGroup =
          globalOwnerGroups.get(ownerKey) ??
          {
            label: `${skill.ownerMcp}（全局共享）`,
            kind: "global-mcp" as const,
            ownerMcp: skill.ownerMcp,
            items: [],
          };

        globalOwnerGroup.items.push(skill);
        globalOwnerGroups.set(ownerKey, globalOwnerGroup);
        continue;
      }

      const unresolvedGroup =
        unresolvedOwnerGroups.get(ownerKey) ??
        {
          label: `${skill.ownerMcp}（当前平台未接入）`,
          kind: "unresolved" as const,
          ownerMcp: skill.ownerMcp,
          mcpId: `unresolved:${ownerKey}`,
          items: [],
          unresolvedOwner: true,
        };

      unresolvedGroup.items.push(skill);
      unresolvedOwnerGroups.set(ownerKey, unresolvedGroup);
      continue;
    }

    const preferredMcpId = resolveSkillMcpStrict(skill, mcps, config);

    if (preferredMcpId) {
      const preferredGroup = groups.find((group) => group.mcpId === preferredMcpId);
      if (preferredGroup) {
        preferredGroup.items.push(skill);
        continue;
      }
    }

    const pluginGroupInfo = getSkillPluginGroup(skill);
    if (pluginGroupInfo) {
      const pluginGroup =
        pluginGroups.get(pluginGroupInfo.label) ??
        {
          label: pluginGroupInfo.label,
          kind: "plugin" as const,
          pluginName: pluginGroupInfo.pluginName,
          items: [],
        };

      pluginGroup.items.push(skill);
      pluginGroups.set(pluginGroupInfo.label, pluginGroup);
      continue;
    }

    const packageName = getSkillPackageName(skill, packageNames);
    if (packageName) {
      const packageGroup =
        packageGroups.get(packageName) ??
        {
          label: `技能套件：${packageName}`,
          kind: "package" as const,
          packageName,
          items: [],
        };

      packageGroup.items.push(skill);
      packageGroups.set(packageName, packageGroup);
      continue;
    }

    if (isGlobalSharedSkill(skill)) {
      globalGroup.items.push(skill);
      continue;
    }

    genericGroup.items.push(skill);
  }

  const resolvedGroups = groups.filter((group) => group.items.length > 0);
  const globalOwnerGroupList = [...globalOwnerGroups.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  );
  const pluginGroupList = [...pluginGroups.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  );
  const packageGroupList = [...packageGroups.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  );
  const unresolvedGroups = [...unresolvedOwnerGroups.values()].sort((left, right) =>
    left.label.localeCompare(right.label),
  );

  return [
    ...resolvedGroups,
    ...globalOwnerGroupList,
    ...pluginGroupList,
    ...packageGroupList,
    globalGroup,
    ...unresolvedGroups,
    genericGroup,
  ].filter((group) => group.items.length > 0);
}

function splitSkillRequirements(requirements: SkillConfigRequirement[]) {
  return {
    manual: requirements.filter((item) => item.category === "manual_required"),
    automatic: requirements.filter((item) => item.category === "automatic"),
    optional: requirements.filter((item) => item.category === "optional"),
  };
}

function buildSkillManualRequirementSummary(
  skill: ExtensionItem,
  config: ConfigEntry[],
): SkillManualRequirementSummary {
  const requirements =
    skill.configRequirements?.filter((item) => item.category === "manual_required") ?? [];
  const sourceByKey: SkillManualRequirementSummary["sourceByKey"] = {};
  let configuredCount = 0;

  for (const requirement of requirements) {
    const source = getHintConfiguredSource(requirement.key, config);
    sourceByKey[requirement.key] = source;

    if (source !== null) {
      configuredCount += 1;
    }
  }

  return {
    requirements,
    configuredCount,
    sourceByKey,
  };
}

function getStatusLabel(status: Platform["status"]) {
  switch (status) {
    case "installed":
      return "已安装";
    case "not_installed":
      return "未安装";
    case "partial_supported":
      return "部分支持";
    case "unsupported":
      return "未支持";
    default:
      return status;
  }
}

function getStatusClass(status: Platform["status"]) {
  switch (status) {
    case "installed":
      return "status-success";
    case "not_installed":
      return "status-failed";
    case "partial_supported":
      return "status-secret";
    case "unsupported":
      return "status-plain";
    default:
      return "";
  }
}

function platformSupportsKind(platform: Platform, kind: ExtensionKind) {
  if (kind === "skill") {
    return platform.supportedCapabilities.includes("skills");
  }

  if (kind === "mcp") {
    return platform.supportedCapabilities.includes("mcps");
  }

  return platform.supportedCapabilities.includes("plugins");
}

function getMigrationKindLabel(kind: MigrationKind) {
  if (kind === "skill") {
    return "技能";
  }

  if (kind === "mcp") {
    return "MCP";
  }

  return "插件";
}

function getChangeStatusLabel(status: ChangeRecord["status"]) {
  switch (status) {
    case "pending":
      return "执行中";
    case "completed":
      return "已完成";
    case "failed":
      return "失败";
    case "rolled_back":
      return "已回滚";
  }
}

function getChangeStatusClassName(status: ChangeRecord["status"]) {
  switch (status) {
    case "completed":
      return "status-success";
    case "failed":
      return "status-failed";
    case "rolled_back":
      return "status-plain";
    case "pending":
      return "status-secret";
  }
}

function getAcceptanceStatusLabel(status: AcceptanceStatus) {
  const labels: Record<AcceptanceStatus, string> = {
    passed: "验收通过",
    warning: "需关注",
    failed: "验收失败",
    skipped: "已跳过",
  };
  return labels[status];
}

function getAcceptanceStatusTone(status: AcceptanceStatus) {
  const tones: Record<AcceptanceStatus, "success" | "warning" | "danger" | "muted"> = {
    passed: "success",
    warning: "warning",
    failed: "danger",
    skipped: "muted",
  };
  return tones[status];
}

function getAcceptanceStatusClassName(status: AcceptanceStatus) {
  const classNames: Record<ReturnType<typeof getAcceptanceStatusTone>, string> = {
    success: "status-success",
    warning: "status-secret",
    danger: "status-failed",
    muted: "status-plain",
  };

  return classNames[getAcceptanceStatusTone(status)];
}

function getAcceptanceFallbackLabel() {
  return "待验收";
}

function getIssueSeverityLabel(severity: DiagnosticIssue["severity"]) {
  switch (severity) {
    case "blocker":
      return "阻塞";
    case "warning":
      return "风险";
    case "suggestion":
      return "建议";
    case "healthy":
      return "健康";
  }
}

function getIssueSeverityPillClass(severity: DiagnosticIssue["severity"]) {
  switch (severity) {
    case "blocker":
      return "status-failed";
    case "warning":
      return "status-secret";
    case "suggestion":
      return "status-plain";
    case "healthy":
      return "status-success";
  }
}

function canMigratePluginRelatedItem(item: ExtensionItem) {
  return item.kind === "skill" || (item.kind === "mcp" && item.source === "config");
}

function isResourceAlreadyInTarget(
  item: ExtensionItem,
  targetSkillNameSet: ReadonlySet<string>,
  targetMcpNameSet: ReadonlySet<string>,
  targetPluginNameSet: ReadonlySet<string>,
) {
  const itemName = item.name.toLowerCase();

  if (item.kind === "skill") {
    return targetSkillNameSet.has(itemName);
  }

  if (item.kind === "mcp") {
    return targetMcpNameSet.has(itemName);
  }

  return targetPluginNameSet.has(itemName);
}

function getSkillSourceLabel(skill: ExtensionItem, platformId: string | null) {
  const location = skill.location.toLowerCase();

  if (location.includes("/.agents/skills/")) {
    return "全局共享";
  }

  if (platformId === "codex" && location.includes("/.codex/plugins/cache/")) {
    return "插件缓存";
  }

  if (platformId === "workbuddy" && location.includes("/.workbuddy/plugins/marketplaces/")) {
    return "插件来源";
  }

  if (platformId === "cursor" && location.includes("/.cursor/extensions/")) {
    return "扩展来源";
  }

  return "平台本地";
}

function getMcpSourceLabel(item: ExtensionItem) {
  if (item.source === "plugin") {
    return "插件来源";
  }

  if (item.source === "config") {
    return "配置文件";
  }

  return item.source || "未知来源";
}

function getPluginSourceLabel(item: ExtensionItem) {
  if (item.source === "plugin-cache") {
    return "插件缓存";
  }

  if (item.source === "settings") {
    return "已启用插件";
  }

  if (item.source === "project-plugin") {
    return "项目插件";
  }

  if (item.source === "plugin") {
    return "插件来源";
  }

  return item.source || "未知来源";
}

function getPluginAssociationKeyFromPlugin(plugin: ExtensionItem) {
  const idSegments = plugin.id.split("/");

  if (plugin.source === "plugin-cache" && idSegments.length >= 3) {
    return `codex:${idSegments[1]}/${idSegments[2]}`;
  }

  if (plugin.source === "settings" && idSegments.length >= 3) {
    return `workbuddy:${idSegments[1]}/${idSegments[2]}`;
  }

  if (plugin.source === "plugin" && plugin.rawConfigRef?.startsWith("projectMcpPlugins.")) {
    return `cursor:${plugin.rawConfigRef}`;
  }

  if (plugin.source === "project-plugin") {
    return `claude:${plugin.id}`;
  }

  return null;
}

function getPluginAssociationKeyFromSkill(skill: ExtensionItem) {
  const codexSegments = getPathSegmentsAfterMarker(skill.location, "/.codex/plugins/cache/");
  if (codexSegments?.[0] && codexSegments[1]) {
    return `codex:${codexSegments[0]}/${codexSegments[1]}`;
  }

  const workBuddySegments = getPathSegmentsAfterMarker(
    skill.location,
    "/.workbuddy/plugins/marketplaces/",
  );
  if (
    workBuddySegments?.[0] &&
    workBuddySegments[2] &&
    (workBuddySegments[1] === "plugins" || workBuddySegments[1] === "external_plugins")
  ) {
    return `workbuddy:${workBuddySegments[0]}/${workBuddySegments[2]}`;
  }

  return null;
}

function getPluginAssociationKeyFromMcp(mcp: ExtensionItem) {
  if (mcp.source === "plugin" && mcp.rawConfigRef?.startsWith("projectMcpPlugins.")) {
    return `cursor:${mcp.rawConfigRef}`;
  }

  return null;
}

function buildPluginAssociatedItemsMap(
  plugins: ExtensionItem[],
  items: ExtensionItem[],
  getItemKey: (item: ExtensionItem) => string | null,
) {
  const pluginIdByAssociationKey = new Map<string, string>();
  const result = new Map<string, ExtensionItem[]>();

  for (const plugin of plugins) {
    const key = getPluginAssociationKeyFromPlugin(plugin);
    if (!key) {
      continue;
    }

    pluginIdByAssociationKey.set(key, plugin.id);
    result.set(plugin.id, []);
  }

  for (const item of items) {
    const key = getItemKey(item);
    const pluginId = key ? pluginIdByAssociationKey.get(key) : null;
    if (!pluginId) {
      continue;
    }

    result.set(pluginId, [...(result.get(pluginId) ?? []), item]);
  }

  for (const [pluginId, associatedItems] of result) {
    result.set(
      pluginId,
      [...associatedItems].sort((left, right) => left.name.localeCompare(right.name)),
    );
  }

  return result;
}

function getBoundConfig(selectedItem: ExtensionItem | null, config: ConfigEntry[]) {
  if (!selectedItem) {
    return [];
  }

  return config.filter((entry) => {
    if (selectedItem.kind === "mcp") {
      if (selectedItem.rawConfigRef) {
        return entry.key.startsWith(selectedItem.rawConfigRef);
      }

      return entry.key.includes(selectedItem.name);
    }

    if (selectedItem.configHints && selectedItem.configHints.length > 0) {
      return selectedItem.configHints.some((hint) => isHintConfigured(hint, [entry]));
    }

    return false;
  });
}

function getPlatformSettings(config: ConfigEntry[]) {
  return config.filter(
    (entry) =>
      !entry.key.startsWith("mcpServers.") && !entry.key.startsWith("mcp_servers."),
  );
}

function buildSecretEntryViews(
  secretEntries: ConfigEntry[],
  mcps: ExtensionItem[],
  skills: ExtensionItem[],
): SecretEntryView[] {
  return secretEntries.map((entry) => {
    const mcpOwner = mcps.find((item) => {
      if (item.kind !== "mcp") {
        return false;
      }

      if (item.rawConfigRef) {
        return entry.key.startsWith(item.rawConfigRef);
      }

      return entry.key.toLowerCase().includes(item.name.toLowerCase());
    });

    if (mcpOwner) {
      return {
        entry,
        ownerLabel: mcpOwner.name,
        scopeLabel: "MCP",
      };
    }

    const skillOwner = skills.find((item) =>
      (item.configHints ?? []).some((hint) => isHintConfigured(hint, [entry])),
    );

    if (skillOwner) {
      return {
        entry,
        ownerLabel: skillOwner.name,
        scopeLabel: "技能",
      };
    }

    return {
      entry,
      ownerLabel: "平台全局配置",
      scopeLabel: "平台",
    };
  });
}

function getConfigEntryId(entry: ConfigEntry) {
  return `${entry.originFile}:${entry.key}`;
}

function AcceptanceCheckList({ report }: { report: AcceptanceReport }) {
  return (
    <div className="acceptance-check-list">
      {report.checks.map((check) => (
        <div key={check.id} className="acceptance-check">
          <div className="acceptance-check-main">
            <div>
              <strong>{check.title}</strong>
              <p className="muted">{check.description}</p>
            </div>
            <span className={`status-pill ${getAcceptanceStatusClassName(check.status)}`}>
              {getAcceptanceStatusLabel(check.status)}
            </span>
          </div>
          {check.evidence.length > 0 ? (
            <ul className="acceptance-evidence-list">
              {check.evidence.map((evidence, index) => (
                <li key={`${check.id}-evidence-${index}`}>{evidence}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}

async function copyTextToClipboard(text: string) {
  if (
    typeof navigator !== "undefined" &&
    "clipboard" in navigator &&
    typeof navigator.clipboard.writeText === "function" &&
    typeof window !== "undefined" &&
    window.isSecureContext
  ) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to legacy copy fallback when clipboard permission is blocked.
    }
  }

  if (typeof document !== "undefined") {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.padding = "0";
    textarea.style.border = "0";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    if (copied) {
      return;
    }
  }

  throw new Error("Clipboard API is unavailable.");
}

export function App() {
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [platformsLoading, setPlatformsLoading] = useState(true);
  const [platformsError, setPlatformsError] = useState<string | null>(null);
  const [selectedPlatformId, setSelectedPlatformId] = useState<string | null>(null);
  const [currentSection, setCurrentSection] = useState<ViewSection>("health");
  const [migrationKind, setMigrationKind] = useState<MigrationKind>("skill");
  const [migrationItemIds, setMigrationItemIds] = useState<string[]>([]);
  const [migrationTargetPlatformId, setMigrationTargetPlatformId] = useState<string | null>(null);
  const [migrationPlans, setMigrationPlans] = useState<MigrationPlan[]>([]);
  const [migrationLoading, setMigrationLoading] = useState(false);
  const [migrationError, setMigrationError] = useState<string | null>(null);
  const [migrationTargetSkills, setMigrationTargetSkills] = useState<ExtensionItem[]>([]);
  const [migrationTargetMcps, setMigrationTargetMcps] = useState<ExtensionItem[]>([]);
  const [migrationTargetPlugins, setMigrationTargetPlugins] = useState<ExtensionItem[]>([]);
  const [migrationTargetItemsLoading, setMigrationTargetItemsLoading] = useState(false);
  const [migrationTargetItemsError, setMigrationTargetItemsError] = useState<string | null>(null);
  const [changes, setChanges] = useState<ChangeRecord[]>([]);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [latestMigrationChange, setLatestMigrationChange] = useState<ChangeRecord | null>(null);
  const [rollbackLoadingId, setRollbackLoadingId] = useState<string | null>(null);
  const [acceptanceRerunChangeId, setAcceptanceRerunChangeId] = useState<string | null>(null);
  const acceptanceRerunChangeIdRef = useRef<string | null>(null);
  const [skills, setSkills] = useState<ExtensionItem[]>([]);
  const [mcps, setMcps] = useState<ExtensionItem[]>([]);
  const [plugins, setPlugins] = useState<ExtensionItem[]>([]);
  const [config, setConfig] = useState<ConfigEntry[]>([]);
  const [resourceStats, setResourceStats] = useState<PlatformResourceStats | null>(null);
  const [healthReport, setHealthReport] = useState<HealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [selectedHealthIssueId, setSelectedHealthIssueId] = useState<string | null>(null);
  const [resourceGraph, setResourceGraph] = useState<ResourceGraph | null>(null);
  const [graphLoading, setGraphLoading] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [focusedGraphNodeIds, setFocusedGraphNodeIds] = useState<string[]>([]);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [selectedResourceId, setSelectedResourceId] = useState<string | null>(null);
  const [revealedSecretValues, setRevealedSecretValues] = useState<Record<string, string>>({});
  const [revealingSecretEntries, setRevealingSecretEntries] = useState<Record<string, boolean>>({});
  const [copiedEntryId, setCopiedEntryId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const toastIdRef = useRef(0);
  const toastTimeoutRef = useRef<number | null>(null);
  const copiedResetTimeoutRef = useRef<number | null>(null);
  const platformDetailsCacheRef = useRef(
    new Map<string, { snapshot: PlatformDetailSnapshot; cachedAt: number }>(),
  );
  const healthCacheRef = useRef(new Map<string, { report: HealthReport; cachedAt: number }>());
  const graphCacheRef = useRef(new Map<string, { graph: ResourceGraph; cachedAt: number }>());
  const platformDetailsRequestRef = useRef(new Map<string, Promise<PlatformDetailSnapshot>>());
  const migrationTargetItemsCacheRef = useRef(
    new Map<string, { snapshot: MigrationTargetItemsSnapshot; cachedAt: number }>(),
  );

  const applyPlatformSnapshot = (snapshot: PlatformDetailSnapshot) => {
    setPlatforms((currentPlatforms) =>
      currentPlatforms.map((platform) =>
        platform.id === snapshot.platform.id ? snapshot.platform : platform,
      ),
    );
    setSkills(snapshot.skills);
    setMcps(snapshot.mcps);
    setPlugins(snapshot.plugins);
    setConfig(snapshot.config);
    setResourceStats(snapshot.stats);
    setSelectedResourceId(
      (current) => current ?? snapshot.mcps[0]?.id ?? snapshot.plugins[0]?.id ?? snapshot.skills[0]?.id ?? null,
    );
    setResourceGraph((current) => (current?.platformId === snapshot.platform.id ? current : null));
    setGraphError(null);
    setGraphLoading(false);
    setFocusedGraphNodeIds([]);
    setMigrationItemIds([]);
    setRevealedSecretValues({});
    setRevealingSecretEntries({});
    setCopiedEntryId(null);
    setMigrationPlans([]);
    setMigrationError(null);
  };

  const getFreshPlatformSnapshot = (platformId: string) => {
    const cached = platformDetailsCacheRef.current.get(platformId);

    if (!cached) {
      return null;
    }

    return Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS ? cached.snapshot : null;
  };

  const getFreshHealthReport = (platformId: string) => {
    const cached = healthCacheRef.current.get(platformId);

    if (!cached) {
      return null;
    }

    return Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS ? cached.report : null;
  };

  const getFreshResourceGraph = (platformId: string) => {
    const cached = graphCacheRef.current.get(platformId);

    if (!cached) {
      return null;
    }

    return Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS ? cached.graph : null;
  };

  const currentHealthReport =
    healthReport && healthReport.platformId === selectedPlatformId ? healthReport : null;
  const currentResourceGraph =
    resourceGraph && resourceGraph.platformId === selectedPlatformId ? resourceGraph : null;

  const loadPlatformSnapshot = (platformId: string) => {
    const inflight = platformDetailsRequestRef.current.get(platformId);
    if (inflight) {
      return inflight;
    }

    const request = getPlatformSnapshot(platformId)
      .then((snapshot) => {
        platformDetailsCacheRef.current.set(platformId, {
          snapshot,
          cachedAt: Date.now(),
        });

        return snapshot;
      })
      .finally(() => {
        platformDetailsRequestRef.current.delete(platformId);
      });

    platformDetailsRequestRef.current.set(platformId, request);

    return request;
  };

  useEffect(() => {
    let cancelled = false;

    async function loadPlatforms() {
      try {
        setPlatformsLoading(true);
        setPlatformsError(null);
        const nextPlatforms = await getPlatforms();

        if (cancelled) {
          return;
        }

        setPlatforms(nextPlatforms);
        setSelectedPlatformId(
          (current) =>
            current ??
            nextPlatforms.find((platform) => platform.id !== GLOBAL_SKILLS_PLATFORM_ID)?.id ??
            nextPlatforms[0]?.id ??
            null,
        );
      } catch (error) {
        if (cancelled) {
          return;
        }

        setPlatformsError(error instanceof Error ? error.message : "平台列表加载失败。");
      } finally {
        if (!cancelled) {
          setPlatformsLoading(false);
        }
      }
    }

    void loadPlatforms();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(
    () => () => {
      if (toastTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(toastTimeoutRef.current);
      }

      if (copiedResetTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copiedResetTimeoutRef.current);
      }
    },
    [],
  );

  const selectedPlatform = useMemo(
    () => platforms.find((platform) => platform.id === selectedPlatformId) ?? null,
    [platforms, selectedPlatformId],
  );

  useEffect(() => {
    const resetDetailsState = (errorMessage: string | null = null) => {
      setSkills([]);
      setMcps([]);
      setPlugins([]);
      setConfig([]);
      setResourceStats(null);
      setHealthReport(null);
      setHealthError(null);
      setHealthLoading(false);
      setSelectedHealthIssueId(null);
      setResourceGraph(null);
      setGraphError(null);
      setGraphLoading(false);
      setFocusedGraphNodeIds([]);
      setSelectedResourceId(null);
      setDetailsError(errorMessage);
      setDetailsLoading(false);
      setRevealedSecretValues({});
      setRevealingSecretEntries({});
      setCopiedEntryId(null);
      setMigrationItemIds([]);
      setMigrationPlans([]);
      setMigrationError(null);
      setMigrationTargetSkills([]);
      setMigrationTargetMcps([]);
      setMigrationTargetPlugins([]);
      setMigrationTargetItemsLoading(false);
      setMigrationTargetItemsError(null);

      if (copiedResetTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copiedResetTimeoutRef.current);
      }
    };

    if (!selectedPlatformId) {
      resetDetailsState(null);
      return;
    }

    let cancelled = false;
    const platformId = selectedPlatformId;

    async function loadDetails() {
      try {
        const cachedSnapshot = getFreshPlatformSnapshot(platformId);

        if (cachedSnapshot) {
          applyPlatformSnapshot(cachedSnapshot);
          setDetailsLoading(false);
          setDetailsError(null);
          return;
        }

        setDetailsLoading(true);
        setDetailsError(null);

        const nextSnapshot = await loadPlatformSnapshot(platformId);

        if (cancelled) {
          return;
        }

        applyPlatformSnapshot(nextSnapshot);
      } catch (error) {
        if (cancelled) {
          return;
        }

        resetDetailsState(error instanceof Error ? error.message : "资源详情加载失败。");
      } finally {
        if (!cancelled) {
          setDetailsLoading(false);
        }
      }
    }

    void loadDetails();

    return () => {
      cancelled = true;
    };
  }, [selectedPlatformId]);

  useEffect(() => {
    if (!selectedPlatformId) {
      setHealthReport(null);
      setHealthError(null);
      setHealthLoading(false);
      return;
    }

    if (currentSection !== "health" && currentSection !== "migration") {
      setHealthLoading(false);
      return;
    }

    let cancelled = false;
    const platformId = selectedPlatformId;

    async function loadHealthReport() {
      try {
        const cachedReport = getFreshHealthReport(platformId);

        if (cachedReport) {
          setHealthReport(cachedReport);
          setHealthError(null);
          setHealthLoading(false);
          return;
        }

        setHealthReport(null);
        setHealthLoading(true);
        setHealthError(null);

        const nextReport = await getPlatformHealth(platformId);

        if (cancelled) {
          return;
        }

        healthCacheRef.current.set(platformId, {
          report: nextReport,
          cachedAt: Date.now(),
        });
        setHealthReport(nextReport);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setHealthReport(null);
        setHealthError(error instanceof Error ? error.message : "体检报告加载失败。");
      } finally {
        if (!cancelled) {
          setHealthLoading(false);
        }
      }
    }

    void loadHealthReport();

    return () => {
      cancelled = true;
    };
  }, [currentSection, selectedPlatformId]);

  useEffect(() => {
    if (!selectedPlatformId) {
      setResourceGraph(null);
      setGraphError(null);
      setGraphLoading(false);
      return;
    }

    if (currentSection !== "graph") {
      setGraphLoading(false);
      return;
    }

    let cancelled = false;
    const platformId = selectedPlatformId;

    async function loadResourceGraph() {
      try {
        const cachedGraph = getFreshResourceGraph(platformId);

        if (cachedGraph) {
          setResourceGraph(cachedGraph);
          setGraphError(null);
          setGraphLoading(false);
          return;
        }

        setResourceGraph(null);
        setGraphLoading(true);
        setGraphError(null);

        const nextGraph = await getResourceGraph(platformId);

        if (cancelled) {
          return;
        }

        graphCacheRef.current.set(platformId, {
          graph: nextGraph,
          cachedAt: Date.now(),
        });
        setResourceGraph(nextGraph);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setResourceGraph(null);
        setGraphError(error instanceof Error ? error.message : "资源图谱加载失败。");
      } finally {
        if (!cancelled) {
          setGraphLoading(false);
        }
      }
    }

    void loadResourceGraph();

    return () => {
      cancelled = true;
    };
  }, [currentSection, selectedPlatformId]);

  useEffect(() => {
    if (!currentHealthReport) {
      setSelectedHealthIssueId(null);
      return;
    }

    setSelectedHealthIssueId((current) =>
      current && currentHealthReport.issues.some((issue) => issue.id === current)
        ? current
        : currentHealthReport.issues[0]?.id ?? null,
    );
  }, [currentHealthReport]);

  const regularPlatforms = useMemo(
    () => platforms.filter((platform) => platform.id !== GLOBAL_SKILLS_PLATFORM_ID),
    [platforms],
  );
  const globalSkillsPlatform = useMemo(
    () => platforms.find((platform) => platform.id === GLOBAL_SKILLS_PLATFORM_ID) ?? null,
    [platforms],
  );
  const isGlobalSkillsSelected = selectedPlatformId === GLOBAL_SKILLS_PLATFORM_ID;
  const selectedPlatformDisplayName = isGlobalSkillsSelected ? "全局共享技能" : selectedPlatform?.name;
  const scopedSkills = useMemo(
    () => (isGlobalSkillsSelected ? skills : skills.filter((skill) => !isGlobalSharedSkill(skill))),
    [isGlobalSkillsSelected, skills],
  );
  const skillGroups = useMemo(
    () => buildSkillGroups(scopedSkills, isGlobalSkillsSelected ? [] : mcps, config),
    [config, isGlobalSkillsSelected, mcps, scopedSkills],
  );
  const mcpOwnedSkillGroups = useMemo(
    () => skillGroups.filter((group) => group.kind === "mcp"),
    [skillGroups],
  );
  const standaloneSkillGroups = useMemo(
    () => {
      const standaloneGroups: SkillGroup[] = [];
      const unresolvedItems: ExtensionItem[] = [];

      for (const group of skillGroups) {
        if (group.kind === "mcp" || group.kind === "plugin") {
          continue;
        }

        if (!isGlobalSkillsSelected && group.kind === "unresolved") {
          unresolvedItems.push(...group.items);
          continue;
        }

        standaloneGroups.push(group);
      }

      if (unresolvedItems.length === 0) {
        return standaloneGroups;
      }

      const genericGroup = standaloneGroups.find((group) => group.kind === "standalone");
      if (genericGroup) {
        return standaloneGroups.map((group) =>
          group === genericGroup
            ? {
                ...group,
                items: [...unresolvedItems, ...group.items],
              }
            : group,
        );
      }

      return [
        ...standaloneGroups,
        {
          label: "通用技能",
          kind: "standalone" as const,
          items: unresolvedItems,
        },
      ];
    },
    [isGlobalSkillsSelected, skillGroups],
  );
  const standaloneSkills = useMemo(
    () => standaloneSkillGroups.flatMap((group) => group.items),
    [standaloneSkillGroups],
  );
  const mcpSkillsById = useMemo(() => {
    const next = new Map<string, ExtensionItem[]>();

    for (const group of mcpOwnedSkillGroups) {
      if (group.mcpId) {
        next.set(group.mcpId, group.items);
      }
    }

    return next;
  }, [mcpOwnedSkillGroups]);
  const supportsSkills = selectedPlatform?.supportedCapabilities.includes("skills") ?? false;
  const supportsMcps = selectedPlatform?.supportedCapabilities.includes("mcps") ?? false;
  const supportsPlugins = selectedPlatform?.supportedCapabilities.includes("plugins") ?? false;
  const supportsConfig = selectedPlatform?.supportedCapabilities.includes("config") ?? false;
  const visibleSkillCount = scopedSkills.length;
  const mcpEnabledCount = resourceStats?.mcps.enabled ?? mcps.length;
  const mcpDiscoverableCount = resourceStats?.mcps.discoverable ?? mcps.length;
  const pluginEnabledCount = resourceStats?.plugins.enabled ?? plugins.length;
  const pluginDiscoverableCount = resourceStats?.plugins.discoverable ?? plugins.length;
  const resourceLookup = useMemo(() => {
    const next = new Map<string, ExtensionItem>();

    for (const item of [...skills, ...mcps, ...plugins]) {
      next.set(item.id, item);
      next.set(`${item.kind}:${item.id}`, item);
    }

    return next;
  }, [mcps, plugins, skills]);
  const selectedResource = useMemo(
    () => {
      const platformResources = isGlobalSkillsSelected ? [] : [...mcps, ...plugins];
      const orderedResources =
        currentSection === "plugins"
          ? [...(isGlobalSkillsSelected ? [] : plugins), ...(isGlobalSkillsSelected ? [] : mcps), ...scopedSkills]
          : [...platformResources, ...scopedSkills];

      return orderedResources.find((item) => item.id === selectedResourceId) ?? null;
    },
    [currentSection, isGlobalSkillsSelected, mcps, plugins, scopedSkills, selectedResourceId],
  );
  const selectedSkillGroup = useMemo(
    () => skillGroups.find((group) => group.items.some((item) => item.id === selectedResourceId)) ?? null,
    [skillGroups, selectedResourceId],
  );
  const selectedMcpSkills = useMemo(() => {
    if (!selectedResource || selectedResource.kind !== "mcp") {
      return [];
    }

    return [...(mcpSkillsById.get(selectedResource.id) ?? [])].sort((left, right) =>
      left.name.localeCompare(right.name),
    );
  }, [mcpSkillsById, selectedResource]);
  const pluginSkillsById = useMemo(
    () => buildPluginAssociatedItemsMap(plugins, skills, getPluginAssociationKeyFromSkill),
    [plugins, skills],
  );
  const pluginMcpsById = useMemo(
    () => buildPluginAssociatedItemsMap(plugins, mcps, getPluginAssociationKeyFromMcp),
    [plugins, mcps],
  );
  const selectedPluginSkills = useMemo(() => {
    if (!selectedResource || selectedResource.kind !== "plugin") {
      return [];
    }

    return pluginSkillsById.get(selectedResource.id) ?? [];
  }, [pluginSkillsById, selectedResource]);
  const selectedPluginMcps = useMemo(() => {
    if (!selectedResource || selectedResource.kind !== "plugin") {
      return [];
    }

    return pluginMcpsById.get(selectedResource.id) ?? [];
  }, [pluginMcpsById, selectedResource]);
  const boundConfig = useMemo(() => getBoundConfig(selectedResource, config), [selectedResource, config]);
  const platformSettings = useMemo(() => getPlatformSettings(config), [config]);
  const secretEntries = useMemo(() => config.filter((entry) => entry.isSecret), [config]);
  const secretEntryViews = useMemo(
    () => buildSecretEntryViews(secretEntries, mcps, skills),
    [mcps, secretEntries, skills],
  );
  const revealedSecretCount = useMemo(
    () =>
      secretEntries.filter((entry) => revealedSecretValues[getConfigEntryId(entry)] !== undefined).length,
    [revealedSecretValues, secretEntries],
  );
  const skillRequirementSections = useMemo(
    () => splitSkillRequirements(selectedResource?.configRequirements ?? []),
    [selectedResource],
  );
  const skillManualRequirementSummaryById = useMemo(() => {
    const summary = new Map<string, SkillManualRequirementSummary>();

    for (const skill of skills) {
      summary.set(skill.id, buildSkillManualRequirementSummary(skill, config));
    }

    return summary;
  }, [skills, config]);
  const selectedSkillManualSummary = useMemo(() => {
    if (!selectedResource || selectedResource.kind !== "skill") {
      return EMPTY_MANUAL_REQUIREMENT_SUMMARY;
    }

    return skillManualRequirementSummaryById.get(selectedResource.id) ?? EMPTY_MANUAL_REQUIREMENT_SUMMARY;
  }, [selectedResource, skillManualRequirementSummaryById]);
  const migrationItems = useMemo(
    () => {
      if (migrationKind === "skill") {
        return standaloneSkills;
      }

      if (migrationKind === "mcp") {
        return mcps;
      }

      return plugins;
    },
    [mcps, migrationKind, plugins, standaloneSkills],
  );
  const migrationTargetPlatforms = useMemo(
    () =>
      platforms.filter(
        (platform) =>
          platform.id !== selectedPlatformId &&
          platform.status === "installed" &&
          platformSupportsKind(platform, migrationKind),
      ),
    [migrationKind, platforms, selectedPlatformId],
  );
  const selectedMigrationItemIdSet = useMemo(
    () => new Set(migrationItemIds),
    [migrationItemIds],
  );
  const selectedMigrationItems = useMemo(
    () => migrationItems.filter((item) => selectedMigrationItemIdSet.has(item.id)),
    [migrationItems, selectedMigrationItemIdSet],
  );
  const healthIssuesByResourceKey = useMemo(
    () => buildHealthIssuesByResourceKey(currentHealthReport),
    [currentHealthReport],
  );
  const selectedMigrationTarget = useMemo(
    () =>
      migrationTargetPlatforms.find((platform) => platform.id === migrationTargetPlatformId) ??
      migrationTargetPlatforms[0] ??
      null,
    [migrationTargetPlatformId, migrationTargetPlatforms],
  );
  const targetSkillNameSet = useMemo(
    () => new Set(migrationTargetSkills.map((item) => item.name.toLowerCase())),
    [migrationTargetSkills],
  );
  const targetMcpNameSet = useMemo(
    () => new Set(migrationTargetMcps.map((item) => item.name.toLowerCase())),
    [migrationTargetMcps],
  );
  const targetPluginNameSet = useMemo(
    () => new Set(migrationTargetPlugins.map((item) => item.name.toLowerCase())),
    [migrationTargetPlugins],
  );
  const relatedSkillsForSelectedMcps = useMemo(() => {
    if (migrationKind !== "mcp" || selectedMigrationItems.length === 0) {
      return [];
    }

    const selectedMcpIds = new Set(selectedMigrationItems.map((item) => item.id));
    const related = new Map<string, ExtensionItem>();

    for (const group of skillGroups) {
      if (group.kind !== "mcp" || !group.mcpId || !selectedMcpIds.has(group.mcpId)) {
        continue;
      }

      for (const skill of group.items) {
        related.set(skill.id, skill);
      }
    }

    return [...related.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [migrationKind, selectedMigrationItems, skillGroups]);
  const relatedResourcesForSelectedPlugins = useMemo(() => {
    if (migrationKind !== "plugin" || selectedMigrationItems.length === 0) {
      return [];
    }

    const related = new Map<string, ExtensionItem>();

    for (const plugin of selectedMigrationItems) {
      for (const skill of pluginSkillsById.get(plugin.id) ?? []) {
        related.set(skill.id, skill);
      }

      for (const mcp of pluginMcpsById.get(plugin.id) ?? []) {
        related.set(mcp.id, mcp);
      }
    }

    return [...related.values()].sort((left, right) => left.name.localeCompare(right.name));
  }, [migrationKind, pluginMcpsById, pluginSkillsById, selectedMigrationItems]);
  const selectedMigrationHealthIssues = useMemo(() => {
    return findHealthIssuesForResources(healthIssuesByResourceKey, [
      ...selectedMigrationItems,
      ...relatedSkillsForSelectedMcps,
      ...relatedResourcesForSelectedPlugins,
    ]);
  }, [
    healthIssuesByResourceKey,
    relatedResourcesForSelectedPlugins,
    relatedSkillsForSelectedMcps,
    selectedMigrationItems,
  ]);
  const migratableResourcesForSelectedPlugins = useMemo(() => {
    if (migrationKind !== "plugin" || !selectedMigrationTarget) {
      return [];
    }

    return relatedResourcesForSelectedPlugins.filter(
      (item) =>
        platformSupportsKind(selectedMigrationTarget, item.kind) &&
        canMigratePluginRelatedItem(item) &&
        !isResourceAlreadyInTarget(item, targetSkillNameSet, targetMcpNameSet, targetPluginNameSet),
    );
  }, [
    migrationKind,
    relatedResourcesForSelectedPlugins,
    selectedMigrationTarget,
    targetMcpNameSet,
    targetPluginNameSet,
    targetSkillNameSet,
  ]);
  const migrationItemStateById = useMemo(() => {
    const nextState = new Map<
      string,
      {
        pluginMigratableResources: ExtensionItem[];
        pluginRelatedResources: ExtensionItem[];
        selectable: boolean;
      }
    >();

    for (const item of migrationItems) {
      const targetExists = isResourceAlreadyInTarget(
        item,
        targetSkillNameSet,
        targetMcpNameSet,
        targetPluginNameSet,
      );
      const pluginRelatedResources =
        item.kind === "plugin"
          ? [
              ...(pluginMcpsById.get(item.id) ?? []),
              ...(pluginSkillsById.get(item.id) ?? []),
            ]
          : [];
      const pluginMigratableResources = pluginRelatedResources.filter(
        (resource) =>
          (!selectedMigrationTarget || platformSupportsKind(selectedMigrationTarget, resource.kind)) &&
          canMigratePluginRelatedItem(resource) &&
          !isResourceAlreadyInTarget(
            resource,
            targetSkillNameSet,
            targetMcpNameSet,
            targetPluginNameSet,
          ),
      );
      const selectable =
        !migrationTargetItemsLoading &&
        (item.kind === "plugin" ? pluginMigratableResources.length > 0 : !targetExists);

      nextState.set(item.id, {
        pluginMigratableResources,
        pluginRelatedResources,
        selectable,
      });
    }

    return nextState;
  }, [
    migrationItems,
    migrationTargetItemsLoading,
    pluginMcpsById,
    pluginSkillsById,
    selectedMigrationTarget,
    targetMcpNameSet,
    targetPluginNameSet,
    targetSkillNameSet,
  ]);
  const selectableMigrationItems = useMemo(
    () => migrationItems.filter((item) => migrationItemStateById.get(item.id)?.selectable ?? false),
    [migrationItemStateById, migrationItems],
  );
  const selectableMigrationItemIdSet = useMemo(
    () => new Set(selectableMigrationItems.map((item) => item.id)),
    [selectableMigrationItems],
  );
  const sectionItems = useMemo(
    () => {
      const sections: Array<{ id: ViewSection; label: string; meta: string }> = [];

      if (selectedPlatform) {
        sections.push({
          id: "health",
          label: "体检中心",
          meta: currentHealthReport
            ? `${currentHealthReport.summary.blockerCount} 阻塞 / ${currentHealthReport.summary.warningCount} 风险`
            : "配置健康度",
        });

        sections.push({
          id: "graph",
          label: "资源图谱",
          meta: currentResourceGraph
            ? `${currentResourceGraph.stats.totalNodeCount} 个节点`
            : "关系解释",
        });
      }

      if (!selectedPlatform || supportsSkills) {
        sections.push({
          id: "skills",
          label: "技能",
          meta:
            mcpOwnedSkillGroups.length > 0
              ? `${standaloneSkills.length} 个独立技能`
              : `${visibleSkillCount} 个技能`,
        });
      }

      if (!selectedPlatform || supportsPlugins) {
        sections.push({
          id: "plugins",
          label: "插件",
          meta: formatCountMeta(pluginEnabledCount, pluginDiscoverableCount, "个插件"),
        });
      }

      if (!selectedPlatform || supportsMcps) {
        sections.push({
          id: "mcps",
          label: "MCP 服务器",
          meta: formatCountMeta(mcpEnabledCount, mcpDiscoverableCount, "个服务"),
        });
      }

      if (!selectedPlatform || supportsConfig) {
        sections.push(
          {
            id: "settings",
            label: "平台设置",
            meta: `${platformSettings.length} 条配置`,
          },
          {
            id: "secrets",
            label: "脱敏管理",
            meta: `${secretEntries.length} 个敏感字段`,
          },
        );
      }

      if (!selectedPlatform || supportsSkills || supportsMcps || supportsPlugins) {
        sections.push({
          id: "migration",
          label: "迁移接入",
          meta: `${migrationTargetPlatforms.length} 个可选目标`,
        });
      }

      return sections;
    },
    [
      mcpDiscoverableCount,
      mcpEnabledCount,
      pluginDiscoverableCount,
      pluginEnabledCount,
      platformSettings.length,
      secretEntries.length,
      selectedPlatform,
      currentHealthReport,
      currentResourceGraph,
      migrationTargetPlatforms.length,
      mcpOwnedSkillGroups.length,
      supportsConfig,
      supportsMcps,
      supportsPlugins,
      supportsSkills,
      standaloneSkills.length,
      visibleSkillCount,
    ],
  );

  useEffect(() => {
    if (sectionItems.length === 0) {
      return;
    }

    if (!sectionItems.some((item) => item.id === currentSection)) {
      setCurrentSection(sectionItems[0].id);
    }
  }, [currentSection, sectionItems]);

  useEffect(() => {
    if (!selectedPlatform) {
      return;
    }

    if (!platformSupportsKind(selectedPlatform, migrationKind)) {
      setMigrationKind(supportsSkills ? "skill" : supportsMcps ? "mcp" : supportsPlugins ? "plugin" : "skill");
      setMigrationItemIds([]);
      setMigrationPlans([]);
      setMigrationError(null);
    }
  }, [migrationKind, selectedPlatform, supportsMcps, supportsPlugins, supportsSkills]);

  useEffect(() => {
    setMigrationItemIds((current) =>
      current.filter((itemId) => selectableMigrationItemIdSet.has(itemId)),
    );
    setMigrationPlans([]);
    setMigrationError(null);
  }, [selectableMigrationItemIdSet]);

  useEffect(() => {
    setMigrationTargetPlatformId((current) => {
      if (current && migrationTargetPlatforms.some((platform) => platform.id === current)) {
        return current;
      }

      return migrationTargetPlatforms[0]?.id ?? null;
    });
    setMigrationPlans([]);
    setMigrationError(null);
  }, [migrationTargetPlatforms]);

  useEffect(() => {
    if (currentSection !== "migration") {
      setMigrationTargetItemsLoading(false);
      return;
    }

    setMigrationTargetSkills([]);
    setMigrationTargetMcps([]);
    setMigrationTargetPlugins([]);
    setMigrationTargetItemsError(null);

    if (!selectedMigrationTarget) {
      setMigrationTargetItemsLoading(false);
      return;
    }

    let cancelled = false;
    const target = selectedMigrationTarget;

    async function loadTargetItems() {
      try {
        const cachedDetails = getFreshPlatformSnapshot(target.id);
        if (cachedDetails) {
          setMigrationTargetSkills(cachedDetails.skills);
          setMigrationTargetMcps(cachedDetails.mcps);
          setMigrationTargetPlugins(cachedDetails.plugins);
          setMigrationTargetItemsLoading(false);
          return;
        }

        const cached = migrationTargetItemsCacheRef.current.get(target.id);
        if (cached && Date.now() - cached.cachedAt <= PLATFORM_DETAILS_CACHE_TTL_MS) {
          setMigrationTargetSkills(cached.snapshot.skills);
          setMigrationTargetMcps(cached.snapshot.mcps);
          setMigrationTargetPlugins(cached.snapshot.plugins);
          setMigrationTargetItemsLoading(false);
          return;
        }

        setMigrationTargetItemsLoading(true);
        const [nextSkills, nextMcps, nextPlugins] = await Promise.all([
          platformSupportsKind(target, "skill") ? getItems(target.id, "skill") : Promise.resolve([]),
          platformSupportsKind(target, "mcp") ? getItems(target.id, "mcp") : Promise.resolve([]),
          platformSupportsKind(target, "plugin") ? getItems(target.id, "plugin") : Promise.resolve([]),
        ]);

        if (cancelled) {
          return;
        }

        migrationTargetItemsCacheRef.current.set(target.id, {
          snapshot: {
            skills: nextSkills,
            mcps: nextMcps,
            plugins: nextPlugins,
          },
          cachedAt: Date.now(),
        });
        setMigrationTargetSkills(nextSkills);
        setMigrationTargetMcps(nextMcps);
        setMigrationTargetPlugins(nextPlugins);
      } catch (error) {
        if (cancelled) {
          return;
        }

        setMigrationTargetItemsError(error instanceof Error ? error.message : "目标平台资源加载失败。");
      } finally {
        if (!cancelled) {
          setMigrationTargetItemsLoading(false);
        }
      }
    }

    void loadTargetItems();

    return () => {
      cancelled = true;
    };
  }, [currentSection, selectedMigrationTarget]);

  const loadRecentChanges = async () => {
    try {
      setChangesLoading(true);
      setChangesError(null);
      const records = await listChanges(10);
      setChanges(records);
      setLatestMigrationChange(records[0] ?? null);
    } catch (error) {
      setChangesError(error instanceof Error ? error.message : "变更记录加载失败。");
    } finally {
      setChangesLoading(false);
    }
  };

  useEffect(() => {
    if (currentSection !== "migration") {
      return;
    }

    void loadRecentChanges();
  }, [currentSection]);

  const skillSourceHint = useMemo(() => {
    if (!selectedPlatform?.id) {
      return "来源：平台技能目录";
    }

    return SKILL_SOURCE_HINT_BY_PLATFORM[selectedPlatform.id] ?? "来源：平台技能目录";
  }, [selectedPlatform?.id]);

  const showToast = (type: ToastState["type"], message: string) => {
    const toastId = toastIdRef.current + 1;
    toastIdRef.current = toastId;
    setToast({ id: toastId, type, message });

    if (toastTimeoutRef.current !== null && typeof window !== "undefined") {
      window.clearTimeout(toastTimeoutRef.current);
    }

    if (typeof window !== "undefined") {
      toastTimeoutRef.current = window.setTimeout(() => {
        setToast((current) => (current?.id === toastId ? null : current));
      }, 1800);
    }
  };

  const rollbackMigrationChange = async (changeId: string) => {
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm("回滚会按备份恢复文件，可能覆盖回滚后用户手动修改的内容。确认继续？");

    if (!confirmed) {
      return;
    }

    try {
      setRollbackLoadingId(changeId);
      const rolledBack = await rollbackChange(changeId);
      setChanges((current) => current.map((item) => (item.id === changeId ? rolledBack : item)));
      setLatestMigrationChange((current) => (current?.id === changeId ? rolledBack : current));
      showToast("success", `已回滚变更 ${changeId}`);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "回滚失败。");
    } finally {
      setRollbackLoadingId(null);
    }
  };

  const handleRerunAcceptance = async (changeId: string) => {
    if (acceptanceRerunChangeIdRef.current !== null) {
      return;
    }

    acceptanceRerunChangeIdRef.current = changeId;

    try {
      setAcceptanceRerunChangeId(changeId);
      setMigrationError(null);
      const acceptance = await runChangeAcceptance(changeId);
      setChanges((current) =>
        current.map((item) =>
          item.id === changeId && item.status === "completed" ? { ...item, acceptance } : item,
        ),
      );
      setLatestMigrationChange((current) =>
        current?.id === changeId && current.status === "completed" ? { ...current, acceptance } : current,
      );
      showToast("success", `已重新验收 ${changeId}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "重新验收失败。";
      setMigrationError(message);
      showToast("error", message);
    } finally {
      if (acceptanceRerunChangeIdRef.current === changeId) {
        acceptanceRerunChangeIdRef.current = null;
        setAcceptanceRerunChangeId(null);
      }
    }
  };

  const fetchSecretValue = async (entry: ConfigEntry) => {
    const entryId = getConfigEntryId(entry);

    if (revealedSecretValues[entryId] !== undefined) {
      return revealedSecretValues[entryId];
    }

    if (!selectedPlatformId) {
      throw new Error("请先选择平台。");
    }

    setRevealingSecretEntries((current) => ({
      ...current,
      [entryId]: true,
    }));

    try {
      const result = await revealConfigValue(selectedPlatformId, {
        key: entry.key,
        originFile: entry.originFile,
      });

      setRevealedSecretValues((current) => ({
        ...current,
        [entryId]: result.valueRaw,
      }));

      return result.valueRaw;
    } finally {
      setRevealingSecretEntries((current) => {
        const next = { ...current };
        delete next[entryId];
        return next;
      });
    }
  };

  const toggleSecretValue = async (entry: ConfigEntry) => {
    if (!entry.isSecret) {
      return;
    }

    const entryId = getConfigEntryId(entry);

    if (revealedSecretValues[entryId] !== undefined) {
      setRevealedSecretValues((current) => {
        const next = { ...current };
        delete next[entryId];
        return next;
      });
      return;
    }

    try {
      await fetchSecretValue(entry);
    } catch (error) {
      showToast("error", error instanceof Error ? error.message : "查看明文失败。");
    }
  };

  const copyConfigValue = async (entry: ConfigEntry) => {
    try {
      const text = entry.isSecret ? await fetchSecretValue(entry) : entry.valuePreview;
      await copyTextToClipboard(text);
      const entryId = getConfigEntryId(entry);
      setCopiedEntryId(entryId);
      showToast("success", "明文已复制");
      if (copiedResetTimeoutRef.current !== null && typeof window !== "undefined") {
        window.clearTimeout(copiedResetTimeoutRef.current);
      }

      if (typeof window !== "undefined") {
        copiedResetTimeoutRef.current = window.setTimeout(() => {
          setCopiedEntryId((current) => (current === entryId ? null : current));
        }, 1500);
      }
    } catch {
      setCopiedEntryId(null);
      showToast("error", "复制失败，请检查剪贴板权限");
    }
  };

  const renderConfigValue = (entry: ConfigEntry) => {
    const entryId = getConfigEntryId(entry);
    const canReveal = entry.isSecret;
    const revealedValue = revealedSecretValues[entryId];
    const revealed = canReveal && revealedValue !== undefined;
    const revealing = Boolean(revealingSecretEntries[entryId]);
    const valueToShow = revealed ? revealedValue : entry.valuePreview;

    return (
      <div className="config-value-wrap">
        <span className={revealed ? "config-value-text config-value-raw" : "config-value-text"}>
          {valueToShow}
        </span>
        {canReveal ? (
          <div className="config-value-actions">
            <button
              type="button"
              className="config-action-btn"
              disabled={revealing}
              onClick={() => void toggleSecretValue(entry)}
            >
              {revealing ? "读取中..." : revealed ? "隐藏明文" : "查看明文"}
            </button>
            {revealed ? (
              <button
                type="button"
                className="config-action-btn config-action-btn-primary"
                onClick={() => void copyConfigValue(entry)}
              >
                {copiedEntryId === entryId ? "已复制" : "复制明文"}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  const findResourceForHealthIssue = (
    issue: DiagnosticIssue,
    action: RemediationAction,
  ) => {
    const directResource =
      (action.resourceId ? resourceLookup.get(action.resourceId) : null) ??
      (action.resourceId && action.resourceId.includes(":")
        ? resourceLookup.get(action.resourceId.split(":").slice(1).join(":"))
        : null);

    if (directResource) {
      return directResource;
    }

    for (const resourceRef of issue.resourceRefs) {
      if (resourceRef.kind !== "skill" && resourceRef.kind !== "mcp" && resourceRef.kind !== "plugin") {
        continue;
      }

      const matchedResource =
        resourceLookup.get(resourceRef.id) ??
        resourceLookup.get(`${resourceRef.kind}:${resourceRef.id}`) ??
        (resourceRef.id.includes(":")
          ? resourceLookup.get(resourceRef.id.split(":").slice(1).join(":"))
          : null);

      if (matchedResource) {
        return matchedResource;
      }
    }

    return null;
  };

  const handleHealthAction = async (issue: DiagnosticIssue, action: RemediationAction) => {
    switch (action.type) {
      case "view_resource": {
        const resource = findResourceForHealthIssue(issue, action);

        if (!resource) {
          showToast("error", "未找到可跳转的资源。");
          return;
        }

        setSelectedResourceId(resource.id);
        setCurrentSection(
          resource.kind === "skill" ? "skills" : resource.kind === "mcp" ? "mcps" : "plugins",
        );
        return;
      }
      case "view_config": {
        setCurrentSection("settings");
        return;
      }
      case "open_graph_focus": {
        const graphNodeIds = action.graphNodeIds?.filter(Boolean) ?? [];

        if (graphNodeIds.length === 0) {
          showToast("error", "当前诊断没有可聚焦的图节点。");
          return;
        }

        setFocusedGraphNodeIds(graphNodeIds);
        setCurrentSection("graph");
        return;
      }
      case "open_migration_preview": {
        const resource = findResourceForHealthIssue(issue, action);

        if (!resource) {
          showToast("error", "未找到可迁移预览的资源。");
          return;
        }

        if (resource.kind === "plugin") {
          showToast("error", "插件本体暂不直接迁移，请在迁移页选择它的可迁移子资源。");
          setSelectedResourceId(resource.id);
          setCurrentSection("plugins");
          return;
        }

        setMigrationKind(resource.kind);
        setMigrationItemIds([resource.id]);
        setMigrationPlans([]);
        setMigrationError(null);
        setCurrentSection("migration");
        return;
      }
      case "reveal_secret": {
        setCurrentSection("secrets");
        return;
      }
      case "copy_env_snippet": {
        const snippet = action.snippet ?? (action.configKey ? `${action.configKey}=` : "");

        if (!snippet) {
          showToast("error", "缺少可复制的配置片段。");
          return;
        }

        try {
          await copyTextToClipboard(snippet);
          showToast("success", "配置片段已复制");
        } catch {
          showToast("error", "复制失败，请检查剪贴板权限");
        }
        return;
      }
      default: {
        showToast("error", `当前动作暂未接入：${action.label}`);
      }
    }
  };

  const toggleMigrationItem = (itemId: string) => {
    if (!selectableMigrationItemIdSet.has(itemId)) {
      return;
    }

    setMigrationItemIds((current) =>
      current.includes(itemId)
        ? current.filter((currentId) => currentId !== itemId)
        : [...current, itemId],
    );
    setMigrationPlans([]);
    setMigrationError(null);
  };

  const selectAllMigrationItems = () => {
    setMigrationItemIds(selectableMigrationItems.map((item) => item.id));
    setMigrationPlans([]);
    setMigrationError(null);
  };

  const clearMigrationItems = () => {
    setMigrationItemIds([]);
    setMigrationPlans([]);
    setMigrationError(null);
  };

  const getTargetPresence = (item: ExtensionItem) => {
    if (migrationTargetItemsLoading) {
      return "checking" as const;
    }

    if (item.kind === "plugin") {
      const itemState = migrationItemStateById.get(item.id);
      const relatedPortableResources =
        itemState?.pluginRelatedResources.filter(canMigratePluginRelatedItem) ?? [];

      if ((itemState?.pluginMigratableResources.length ?? 0) > 0) {
        return "missing" as const;
      }

      if (relatedPortableResources.length > 0) {
        return "exists" as const;
      }
    }

    return isResourceAlreadyInTarget(
      item,
      targetSkillNameSet,
      targetMcpNameSet,
      targetPluginNameSet,
    )
      ? "exists" as const
      : "missing" as const;
  };

  const buildCurrentMigrationRequests = (): MigrationRequest[] => {
    if (!selectedPlatform || !selectedMigrationTarget || selectedMigrationItems.length === 0) {
      return [];
    }

    const requests = new Map<string, MigrationRequest>();
    const addRequest = (item: ExtensionItem) => {
      if (item.kind === "plugin") {
        return;
      }

      requests.set(`${item.kind}:${item.id}`, {
        sourcePlatform: selectedPlatform.id,
        targetPlatform: selectedMigrationTarget.id,
        kind: item.kind,
        itemId: item.id,
      });
    };

    if (migrationKind === "plugin") {
      migratableResourcesForSelectedPlugins.forEach(addRequest);
    } else {
      selectedMigrationItems.forEach(addRequest);
    }

    if (migrationKind === "mcp" && platformSupportsKind(selectedMigrationTarget, "skill")) {
      relatedSkillsForSelectedMcps.forEach(addRequest);
    }

    return [...requests.values()];
  };

  const previewMigration = async () => {
    const requests = buildCurrentMigrationRequests();
    if (requests.length === 0) {
      setMigrationError(
        migrationKind === "plugin"
          ? "当前选中的插件没有可直接迁移的子资源；平台专属插件本体暂不做跨平台安装。"
          : "请至少选择一个源资源和目标平台。",
      );
      return;
    }

    try {
      setMigrationLoading(true);
      setMigrationError(null);
      const nextPlans = await Promise.all(requests.map((request) => buildMigrationPlan(request)));
      setMigrationPlans(nextPlans);
    } catch (error) {
      setMigrationPlans([]);
      setMigrationError(error instanceof Error ? error.message : "迁移预览生成失败。");
    } finally {
      setMigrationLoading(false);
    }
  };

  const executeMigration = async () => {
    const requests = buildCurrentMigrationRequests();
    if (requests.length === 0) {
      setMigrationError(
        migrationKind === "plugin"
          ? "当前选中的插件没有可直接迁移的子资源；平台专属插件本体暂不做跨平台安装。"
          : "请至少选择一个源资源和目标平台。",
      );
      return;
    }

    if (migrationPlans.length === 0) {
      setMigrationError("请先生成迁移预览。");
      return;
    }

    const conflictedPlans = migrationPlans.filter((plan) => plan.conflicts.length > 0);
    if (conflictedPlans.length > 0) {
      setMigrationError(`还有 ${conflictedPlans.length} 个资源存在冲突，暂不能批量执行。`);
      return;
    }

    try {
      setMigrationLoading(true);
      setMigrationError(null);

      const governedResult: GovernedMigrationApplyResult = await applyGovernedMigration({ requests });
      setLatestMigrationChange(governedResult.change);
      setChanges((current) => [
        governedResult.change,
        ...current.filter((item) => item.id !== governedResult.change.id),
      ]);
      const results = governedResult.results.map((result, index) => ({
        itemId: requests[index]?.itemId ?? `${index + 1}`,
        success: result.success,
        message: result.summary,
      }));
      const failed = results.filter((result) => !result.success);
      const successCount = results.length - failed.length;

      if (failed.length > 0) {
        const requestItems =
          migrationKind === "plugin"
            ? migratableResourcesForSelectedPlugins
            : [...selectedMigrationItems, ...relatedSkillsForSelectedMcps];
        const failedNames = failed
          .map((result) => requestItems.find((item) => item.id === result.itemId)?.name ?? result.itemId)
          .join("、");
        const message = `成功 ${successCount} 个，失败 ${failed.length} 个：${failedNames}`;
        setMigrationError(message);
        showToast("error", message);
        return;
      }

      setMigrationPlans([]);
      if (selectedPlatformId) {
        healthCacheRef.current.delete(selectedPlatformId);
      }
      platformDetailsCacheRef.current.delete(selectedMigrationTarget.id);
      migrationTargetItemsCacheRef.current.delete(selectedMigrationTarget.id);
      healthCacheRef.current.delete(selectedMigrationTarget.id);
      setHealthReport((current) =>
        current &&
        (current.platformId === selectedPlatformId || current.platformId === selectedMigrationTarget.id)
          ? null
          : current,
      );
      showToast("success", `已迁移 ${successCount} 个资源`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "迁移执行失败。";
      setMigrationError(message);
      showToast("error", message);
      void loadRecentChanges();
    } finally {
      setMigrationLoading(false);
    }
  };

  return (
    <main className="settings-shell">
      <aside className="settings-sidebar">
        <div className="sidebar-profile sidebar-block">
          <div className="avatar-circle">
            A
          </div>
          <div>
            <div className="sidebar-name">AI Platform Manager</div>
            <div className="sidebar-caption">本机配置工作区</div>
            {selectedPlatform ? (
              <div className="sidebar-current">
                <span className={`status-dot ${getStatusClass(selectedPlatform.status)}`} />
                <span>{selectedPlatformDisplayName}</span>
              </div>
            ) : null}
          </div>
        </div>

        <PlatformList
          platforms={regularPlatforms}
          selectedPlatformId={selectedPlatformId}
          loading={platformsLoading}
          error={platformsError}
          onSelect={(platformId) => {
            setSelectedPlatformId(platformId);
            setSelectedResourceId(null);
          }}
        />

        {!platformsLoading && !platformsError && globalSkillsPlatform ? (
          <section className="sidebar-block global-scope-block">
            <div className="sidebar-block-header">
              <div className="sidebar-block-title">全局共享</div>
              <span className="sidebar-block-count">1</span>
            </div>
            <button
              type="button"
              className={
                isGlobalSkillsSelected
                  ? "platform-card platform-card-active global-scope-card"
                  : "platform-card global-scope-card"
              }
              onClick={() => {
                setSelectedPlatformId(globalSkillsPlatform.id);
                setSelectedResourceId(null);
              }}
            >
              <div className="platform-card-titlebar">
                <strong className="platform-card-title">全局共享技能</strong>
                <span className={`status-pill platform-status ${getStatusClass(globalSkillsPlatform.status)}`}>
                  <span className={`status-dot ${getStatusClass(globalSkillsPlatform.status)}`} />
                  {getStatusLabel(globalSkillsPlatform.status)}
                </span>
              </div>
              <div className="platform-card-meta">
                <span>不隶属单个平台</span>
                <span>{globalSkillsPlatform.configLocations.length} 个共享目录</span>
              </div>
            </button>
          </section>
        ) : null}

      </aside>

      <section className="settings-main">
        <header className="settings-header">
          <div>
            <h1 className="settings-title">
              {selectedPlatform ? `${selectedPlatformDisplayName} · 集成与配置` : "请选择平台"}
            </h1>
            <p className="settings-subtitle">
              统一管理平台资源、MCP 集成、技能依赖与配置状态。
            </p>
          </div>
          {selectedPlatform ? (
            <div className="settings-stats">
              <div className="stat-chip stat-chip-status">
                <span>状态</span>
                <strong className={`status-pill ${getStatusClass(selectedPlatform.status)}`}>
                  {getStatusLabel(selectedPlatform.status)}
                </strong>
              </div>
              {supportsSkills ? (
                <div className="stat-chip">
                  <span>技能</span>
                  <strong>{visibleSkillCount}</strong>
                </div>
              ) : null}
              {supportsMcps ? (
                <div className="stat-chip">
                  <span>MCP</span>
                  <strong>{`${mcpEnabledCount}/${mcpDiscoverableCount}`}</strong>
                </div>
              ) : null}
              {supportsPlugins ? (
                <div className="stat-chip">
                  <span>插件</span>
                  <strong>{`${pluginEnabledCount}/${pluginDiscoverableCount}`}</strong>
                </div>
              ) : null}
              {supportsConfig ? (
                <div className="stat-chip">
                  <span>配置项</span>
                  <strong>{config.length}</strong>
                </div>
              ) : null}
            </div>
          ) : null}
        </header>

        {selectedPlatform && sectionItems.length > 0 ? (
          <nav className="section-tabs" aria-label="资源导航">
            {sectionItems.map((sectionItem) => (
              <button
                key={sectionItem.id}
                type="button"
                className={currentSection === sectionItem.id ? "section-tab section-tab-active" : "section-tab"}
                onClick={() => setCurrentSection(sectionItem.id)}
              >
                <span className="section-tab-main">{sectionItem.label}</span>
                <span className="section-tab-meta">{sectionItem.meta}</span>
              </button>
            ))}
          </nav>
        ) : null}

        {!selectedPlatform ? (
          <section className="content-card empty-card">
            <h2>请先选择一个平台</h2>
            <p>左侧选择平台后，这里会展示平台资源、MCP 服务器、技能归属与配置详情。</p>
          </section>
        ) : (
          <>
            <div
              className={
                currentSection === "secrets" || currentSection === "migration" || currentSection === "graph"
                  ? "content-grid content-grid-single"
                  : "content-grid"
              }
            >
              <div className="content-stack">
                {currentSection === "health" ? (
                  <HealthCenter
                    report={currentHealthReport}
                    loading={healthLoading}
                    error={healthError}
                    selectedIssueId={selectedHealthIssueId}
                    onSelectIssue={setSelectedHealthIssueId}
                    onAction={handleHealthAction}
                  />
                ) : null}

                {currentSection === "graph" ? (
                  <ResourceGraphFocus
                    graph={currentResourceGraph}
                    loading={graphLoading}
                    error={graphError}
                    focusedNodeIds={focusedGraphNodeIds}
                    onFocusNodeIdsChange={setFocusedGraphNodeIds}
                  />
                ) : null}

                {currentSection === "plugins" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">插件</h2>
                        <p className="card-subtitle">
                          作为独立资源查看平台插件，不包含普通 IDE 扩展。
                        </p>
                      </div>
                      <span className="card-count">{`${pluginEnabledCount}/${pluginDiscoverableCount}`}</span>
                    </div>

                    <div className="table-shell">
                      <table className="settings-table primary-table">
                        <thead>
                          <tr>
                            <th>插件</th>
                            <th>来源</th>
                            <th>说明</th>
                            <th>子资源</th>
                            <th>位置</th>
                            <th>状态</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plugins.map((item) => {
                            const relatedSkills = pluginSkillsById.get(item.id) ?? [];
                            const relatedMcps = pluginMcpsById.get(item.id) ?? [];
                            const previewResources = [...relatedMcps, ...relatedSkills].slice(
                              0,
                              RELATED_RESOURCE_PREVIEW_LIMIT,
                            );
                            const hiddenCount = relatedMcps.length + relatedSkills.length - previewResources.length;

                            return (
                              <tr
                                key={item.id}
                                className={selectedResourceId === item.id ? "row-active" : ""}
                                onClick={() => setSelectedResourceId(item.id)}
                              >
                                <td>{item.name}</td>
                                <td>
                                  <span className="status-pill status-plain">
                                    {getPluginSourceLabel(item)}
                                  </span>
                                </td>
                                <td className="skill-description-cell">
                                  {item.description ?? "暂无插件说明"}
                                </td>
                                <td>
                                  <div className="related-skill-summary">
                                    <span
                                      className={`status-pill ${
                                        relatedSkills.length + relatedMcps.length > 0
                                          ? "status-success"
                                          : "status-plain"
                                      }`}
                                    >
                                      {relatedSkills.length + relatedMcps.length > 0
                                        ? `${relatedSkills.length} 技能 / ${relatedMcps.length} MCP`
                                        : "无子资源"}
                                    </span>
                                    {previewResources.length > 0 ? (
                                      <div className="related-skill-list">
                                        {previewResources.map((resource) => (
                                          <span key={resource.id} className="related-skill-chip">
                                            {resource.kind === "mcp" ? "MCP · " : "Skill · "}
                                            {resource.name}
                                          </span>
                                        ))}
                                        {hiddenCount > 0 ? (
                                          <span className="related-skill-chip related-skill-chip-more">
                                            +{hiddenCount}
                                          </span>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                </td>
                                <td>{item.location}</td>
                                <td className="status-cell">
                                  <span className={`status-pill ${item.enabled ? "status-success" : "status-failed"}`}>
                                    {item.enabled ? "已启用" : "未启用"}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {plugins.length === 0 ? (
                      <div className="empty-card compact-empty">
                        <p>当前平台暂无可识别插件。</p>
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {currentSection === "mcps" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">MCP 服务器</h2>
                        <p className="card-subtitle">已启用 MCP 与可发现 MCP（仅展示已启用清单）</p>
                      </div>
                      <span className="card-count">{`${mcpEnabledCount}/${mcpDiscoverableCount}`}</span>
                    </div>
                    <div className="table-shell">
                      <table className="settings-table primary-table">
                        <thead>
                          <tr>
                            <th>MCP</th>
                            <th>来源</th>
                            <th>配置引用</th>
                            <th>关联技能</th>
                          </tr>
                        </thead>
                        <tbody>
                          {mcps.map((item) => {
                            const relatedSkills = mcpSkillsById.get(item.id) ?? [];
                            const previewSkills = relatedSkills.slice(0, RELATED_RESOURCE_PREVIEW_LIMIT);
                            const hiddenSkillCount = relatedSkills.length - previewSkills.length;

                            return (
                              <tr
                                key={item.id}
                                className={selectedResourceId === item.id ? "row-active" : ""}
                                onClick={() => setSelectedResourceId(item.id)}
                              >
                                <td>{item.name}</td>
                                <td>
                                  <div className="secret-owner">
                                    <span
                                      className={`status-pill ${
                                        item.source === "plugin" ? "status-secret" : "status-plain"
                                      }`}
                                    >
                                      {getMcpSourceLabel(item)}
                                    </span>
                                    <span>{item.location}</span>
                                  </div>
                                </td>
                                <td>{item.rawConfigRef ?? "-"}</td>
                                <td>
                                  <div className="related-skill-summary">
                                    <span
                                      className={`status-pill ${
                                        relatedSkills.length > 0 ? "status-success" : "status-plain"
                                      }`}
                                    >
                                      {relatedSkills.length > 0
                                        ? `${relatedSkills.length} 个关联技能`
                                        : "无关联技能"}
                                    </span>
                                    {relatedSkills.length > 0 ? (
                                      <div className="related-skill-list">
                                        {previewSkills.map((skill) => (
                                          <span key={skill.id} className="related-skill-chip">
                                            {skill.name}
                                          </span>
                                        ))}
                                        {hiddenSkillCount > 0 ? (
                                          <span className="related-skill-chip related-skill-chip-more">
                                            +{hiddenSkillCount}
                                          </span>
                                        ) : null}
                                      </div>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}

                {currentSection === "skills" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">技能</h2>
                        <p className="card-subtitle">
                          {skillSourceHint}；插件技能归入插件页，MCP 技能归入对应 MCP。
                        </p>
                      </div>
                      <span className="card-count">
                        {mcpOwnedSkillGroups.length > 0
                          ? `${standaloneSkills.length}/${visibleSkillCount}`
                          : visibleSkillCount}
                      </span>
                    </div>

                    {detailsLoading ? <p className="muted">正在加载技能...</p> : null}
                    {detailsError ? <p className="error">{detailsError}</p> : null}

                    {!detailsLoading &&
                      !detailsError &&
                      standaloneSkillGroups.map((group) => (
                        <div key={`${group.mcpId ?? "generic"}:${group.label}`} className="group-block">
                          <div className="group-heading">
                            <strong>{group.label}</strong>
                            {group.unresolvedOwner ? (
                              <span className="status-pill status-secret">当前平台未接入</span>
                            ) : null}
                            {group.kind === "global-mcp" ? (
                              <span className="status-pill status-plain">全局共享</span>
                            ) : null}
                            {group.kind === "plugin" ? (
                              <span className="status-pill status-plain">插件来源</span>
                            ) : null}
                            {group.kind === "package" ? (
                              <span className="status-pill status-plain">统一管理</span>
                            ) : null}
                            {group.kind === "global" ? (
                              <span className="status-pill status-plain">全局共享</span>
                            ) : null}
                            <span className="group-count">{group.items.length}</span>
                          </div>
                          <div className="table-shell">
                            <table className="settings-table primary-table">
                              <thead>
                                <tr>
                                  <th>技能</th>
                                  <th>来源</th>
                                  <th>功能简介</th>
                                  <th>手工必配</th>
                                </tr>
                              </thead>
                              <tbody>
                                {group.items.map((item) => {
                                  const manualSummary =
                                    skillManualRequirementSummaryById.get(item.id)
                                      ?? EMPTY_MANUAL_REQUIREMENT_SUMMARY;
                                  const requirementTotal = manualSummary.requirements.length;

                                  return (
                                    <tr
                                      key={item.id}
                                      className={selectedResourceId === item.id ? "row-active" : ""}
                                      onClick={() => setSelectedResourceId(item.id)}
                                    >
                                      <td>{item.name}</td>
                                      <td className="status-cell">
                                        <span className="status-pill status-plain">
                                          {getSkillSourceLabel(item, selectedPlatform?.id ?? null)}
                                        </span>
                                      </td>
                                      <td className="skill-description-cell">{item.description ?? "暂无功能说明"}</td>
                                      <td className="status-cell">
                                        {requirementTotal > 0 ? (
                                          <span
                                            className={`status-pill ${manualSummary.configuredCount === requirementTotal ? "status-success" : "status-secret"}`}
                                          >
                                            {manualSummary.configuredCount}/{requirementTotal} 已配置
                                          </span>
                                        ) : (
                                          <span className="muted">无</span>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}

                    {!detailsLoading && !detailsError && standaloneSkillGroups.length === 0 ? (
                      <div className="empty-card compact-empty">
                        <p>当前没有独立技能；已归属 MCP 的技能请在 MCP 服务器中查看。</p>
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {currentSection === "settings" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">平台设置</h2>
                        <p className="card-subtitle">平台级配置项与基础路径信息</p>
                      </div>
                      <span className="card-count">{platformSettings.length}</span>
                    </div>
                    <div className="table-shell">
                      <table className="settings-table primary-table table-static">
                        <thead>
                          <tr>
                            <th>项目</th>
                            <th>值</th>
                          </tr>
                        </thead>
                        <tbody>
                          {selectedPlatform.configLocations.map((location) => (
                            <tr key={location}>
                              <td>配置路径</td>
                              <td>{location}</td>
                            </tr>
                          ))}
                          {platformSettings.slice(0, 12).map((entry) => (
                            <tr key={`${entry.originFile}:${entry.key}`}>
                              <td>{entry.key}</td>
                              <td>{renderConfigValue(entry)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ) : null}

                {currentSection === "secrets" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">脱敏管理区域</h2>
                        <p className="card-subtitle">
                          汇总敏感字段，统一管理脱敏状态并支持按需查看、复制明文。
                        </p>
                      </div>
                      <div className="card-header-actions">
                        {revealedSecretCount > 0 ? (
                          <button
                            type="button"
                            className="ghost-action-btn"
                            onClick={() => setRevealedSecretValues({})}
                          >
                            一键隐藏明文
                          </button>
                        ) : null}
                        <span className="card-count">{secretEntries.length}</span>
                      </div>
                    </div>

                    <div className="secret-summary">
                      <span className="status-pill status-secret">
                        脱敏中 {Math.max(secretEntries.length - revealedSecretCount, 0)}
                      </span>
                      <span className="status-pill status-plain">明文展开 {revealedSecretCount}</span>
                    </div>

                    {secretEntryViews.length > 0 ? (
                      <div className="table-shell">
                        <table className="settings-table primary-table table-static">
                          <thead>
                            <tr>
                              <th>字段</th>
                              <th>归属</th>
                              <th>类型</th>
                              <th>值</th>
                              <th>状态</th>
                            </tr>
                          </thead>
                          <tbody>
                            {secretEntryViews.map((item) => {
                              const entryId = getConfigEntryId(item.entry);
                              const revealed = revealedSecretValues[entryId] !== undefined;

                              return (
                                <tr key={entryId}>
                                  <td>{item.entry.key}</td>
                                  <td>
                                    <div className="secret-owner">
                                      <span>{item.ownerLabel}</span>
                                      <span className="status-pill status-plain secret-scope-pill">
                                        {item.scopeLabel}
                                      </span>
                                    </div>
                                  </td>
                                  <td>{item.entry.secretType ?? "敏感字段"}</td>
                                  <td>{renderConfigValue(item.entry)}</td>
                                  <td className="status-cell">
                                    <span className={`status-pill ${revealed ? "status-plain" : "status-secret"}`}>
                                      {revealed ? "明文已展开" : "脱敏中"}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="empty-card compact-empty">
                        <p>当前平台暂无检测到敏感配置。</p>
                      </div>
                    )}
                  </section>
                ) : null}

                {currentSection === "migration" ? (
                  <section className="content-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">跨平台迁移接入</h2>
                        <p className="card-subtitle">
                          从当前平台选择 Skill、MCP 或插件子资源，迁移到另一个已安装平台。
                        </p>
                      </div>
                      <span className="card-count">{migrationItems.length}</span>
                    </div>

                    <div className="migration-toolbar">
                      <div className="segmented-control" aria-label="迁移类型">
                        <button
                          type="button"
                          className={
                            migrationKind === "skill"
                              ? "segment-button segment-button-active"
                              : "segment-button"
                          }
                          disabled={!supportsSkills}
                          onClick={() => {
                            setMigrationKind("skill");
                            setMigrationItemIds([]);
                            setMigrationPlans([]);
                            setMigrationError(null);
                          }}
                        >
                          技能
                        </button>
                        <button
                          type="button"
                          className={
                            migrationKind === "mcp"
                              ? "segment-button segment-button-active"
                              : "segment-button"
                          }
                          disabled={!supportsMcps}
                          onClick={() => {
                            setMigrationKind("mcp");
                            setMigrationItemIds([]);
                            setMigrationPlans([]);
                            setMigrationError(null);
                          }}
                        >
                          MCP
                        </button>
                        <button
                          type="button"
                          className={
                            migrationKind === "plugin"
                              ? "segment-button segment-button-active"
                              : "segment-button"
                          }
                          disabled={!supportsPlugins}
                          onClick={() => {
                            setMigrationKind("plugin");
                            setMigrationItemIds([]);
                            setMigrationPlans([]);
                            setMigrationError(null);
                          }}
                        >
                          插件
                        </button>
                      </div>

                      <label className="field-control">
                        <span>目标平台</span>
                        <select
                          value={selectedMigrationTarget?.id ?? ""}
                          onChange={(event) => {
                            setMigrationTargetPlatformId(event.target.value || null);
                            setMigrationPlans([]);
                            setMigrationError(null);
                          }}
                        >
                          {migrationTargetPlatforms.length === 0 ? (
                            <option value="">暂无可迁移目标</option>
                          ) : null}
                          {migrationTargetPlatforms.map((platform) => (
                            <option key={platform.id} value={platform.id}>
                              {platform.name}
                            </option>
                          ))}
                        </select>
                      </label>

                      <div className="migration-actions">
                        <button
                          type="button"
                          className="ghost-action-btn"
                          disabled={selectedMigrationItems.length === 0 || !selectedMigrationTarget || migrationLoading}
                          onClick={() => void previewMigration()}
                        >
                          {migrationLoading ? "处理中..." : "生成预览"}
                        </button>
                        <button
                          type="button"
                          className="primary-action-btn"
                          disabled={
                            migrationPlans.length === 0 ||
                            migrationPlans.some((plan) => plan.conflicts.length > 0) ||
                            !selectedMigrationTarget ||
                            migrationLoading
                          }
                          onClick={() => void executeMigration()}
                        >
                          执行迁移
                        </button>
                      </div>
                    </div>

                    {migrationError ? <p className="error">{migrationError}</p> : null}
                    {migrationTargetItemsError ? <p className="error">{migrationTargetItemsError}</p> : null}
                    {healthError ? <p className="error">健康诊断加载失败：{healthError}</p> : null}
                    {latestMigrationChange ? (
                      <div className="change-result-panel">
                        <div className="detail-row">
                          <strong>最近执行结果</strong>
                          <span className={`status-pill ${getChangeStatusClassName(latestMigrationChange.status)}`}>
                            {getChangeStatusLabel(latestMigrationChange.status)}
                          </span>
                        </div>
                        <div className="change-file-grid">
                          <div>
                            <span className="detail-key">changeId</span>
                            <code>{latestMigrationChange.id}</code>
                          </div>
                          <div>
                            <span className="detail-key">changedFiles</span>
                            <span>{latestMigrationChange.changedFiles.length}</span>
                          </div>
                          <div>
                            <span className="detail-key">backupFiles</span>
                            <span>{latestMigrationChange.backupFiles.length}</span>
                          </div>
                        </div>
                        {latestMigrationChange.acceptance ? (
                          <div className="acceptance-panel">
                            <div className="acceptance-panel-header">
                              <div>
                                <strong>迁移验收</strong>
                                <span className="muted">生成于 {latestMigrationChange.acceptance.generatedAt}</span>
                              </div>
                              <span
                                className={`status-pill ${getAcceptanceStatusClassName(
                                  latestMigrationChange.acceptance.status,
                                )}`}
                              >
                                {getAcceptanceStatusLabel(latestMigrationChange.acceptance.status)}
                              </span>
                            </div>
                            <div className="acceptance-summary">
                              <span>通过 {latestMigrationChange.acceptance.summary.passed}</span>
                              <span>关注 {latestMigrationChange.acceptance.summary.warning}</span>
                              <span>失败 {latestMigrationChange.acceptance.summary.failed}</span>
                              <span>跳过 {latestMigrationChange.acceptance.summary.skipped}</span>
                            </div>
                            <AcceptanceCheckList report={latestMigrationChange.acceptance} />
                          </div>
                        ) : latestMigrationChange.status === "completed" ? (
                          <div className="acceptance-panel">
                            <div className="acceptance-panel-header">
                              <div>
                                <strong>迁移验收</strong>
                                <span className="muted">尚未生成验收报告</span>
                              </div>
                              <span className="status-pill status-plain">{getAcceptanceFallbackLabel()}</span>
                            </div>
                            <p className="acceptance-panel-note">
                              该变更已完成，但还没有本地验收结果。可在最近变更中点击“重新验收”生成验证报告。
                            </p>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {selectedMigrationHealthIssues.length > 0 ? (
                      <div className="migration-diagnostic-list">
                        <div className="subsection-heading">相关诊断</div>
                        {selectedMigrationHealthIssues.map((issue) => (
                          <button
                            key={issue.id}
                            type="button"
                            className="migration-diagnostic-item"
                            onClick={() => {
                              setSelectedHealthIssueId(issue.id);
                              setCurrentSection("health");
                            }}
                          >
                            <span className={`status-pill ${getIssueSeverityPillClass(issue.severity)}`}>
                              {getIssueSeverityLabel(issue.severity)}
                            </span>
                            <strong>{issue.title}</strong>
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div className="migration-selection-bar">
                      <div>
                        已选择 <strong>{selectedMigrationItems.length}</strong> / {migrationItems.length}
                      </div>
                      <div className="migration-selection-actions">
                        <button
                          type="button"
                          className="ghost-action-btn"
                          disabled={
                            selectableMigrationItems.length === 0 ||
                            selectedMigrationItems.length === selectableMigrationItems.length
                          }
                          onClick={selectAllMigrationItems}
                        >
                          全选当前类型
                        </button>
                        <button
                          type="button"
                          className="ghost-action-btn"
                          disabled={selectedMigrationItems.length === 0}
                          onClick={clearMigrationItems}
                        >
                          清空选择
                        </button>
                      </div>
                    </div>

                    {selectedMigrationItems.length > 0 ? (
                      <div className="migration-selected-summary">
                        <span className="status-pill status-plain">批量迁移</span>
                        <strong>{selectedMigrationItems.length} 个{getMigrationKindLabel(migrationKind)}</strong>
                        <div className="migration-selected-list">
                          {selectedMigrationItems.slice(0, 5).map((item) => (
                            <span key={item.id} className="migration-selected-name">
                              {item.name}
                            </span>
                          ))}
                          {selectedMigrationItems.length > 5 ? (
                            <span className="migration-selected-name">+{selectedMigrationItems.length - 5}</span>
                          ) : null}
                        </div>
                        {relatedSkillsForSelectedMcps.length > 0 ? (
                          <span className="status-pill status-secret">
                            附带 {relatedSkillsForSelectedMcps.length} 个关联技能
                          </span>
                        ) : null}
                        {migrationKind === "plugin" && relatedResourcesForSelectedPlugins.length > 0 ? (
                          <span className="status-pill status-plain">
                            关联 {relatedResourcesForSelectedPlugins.length} 个子资源
                          </span>
                        ) : null}
                        {migrationKind === "plugin" ? (
                          <span
                            className={`status-pill ${
                              migratableResourcesForSelectedPlugins.length > 0 ? "status-success" : "status-secret"
                            }`}
                          >
                            可迁移 {migratableResourcesForSelectedPlugins.length} 个
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {selectedMigrationItems.length > 0 ? (
                      <div className="migration-safety-summary">
                        <div>
                          <strong>依赖闭包</strong>
                          <span>
                            {migrationKind === "mcp"
                              ? `将同时考虑 ${relatedSkillsForSelectedMcps.length} 个关联技能`
                              : migrationKind === "plugin"
                                ? `将同时考虑 ${relatedResourcesForSelectedPlugins.length} 个插件子资源`
                                : "当前为独立技能迁移"}
                          </span>
                        </div>
                        <div>
                          <strong>健康风险</strong>
                          <span>
                            {healthLoading
                              ? "正在加载诊断..."
                              : healthError
                                ? "诊断加载失败，暂不能判断风险"
                                : !currentHealthReport
                                  ? "诊断尚不可用，暂不能判断风险"
                                  : selectedMigrationHealthIssues.length > 0
                                    ? `${selectedMigrationHealthIssues.length} 条相关诊断项`
                                    : "未发现相关阻塞或风险"}
                          </span>
                        </div>
                        <div>
                          <strong>安全边界</strong>
                          <span>执行前必须生成预览；写入结果会保留 changedFiles 便于追踪。</span>
                        </div>
                      </div>
                    ) : null}

                    <div className="change-history-panel">
                      <div className="card-header compact-card-header">
                        <div>
                          <h3 className="subsection-title">最近变更</h3>
                          <p className="card-subtitle">迁移写入会记录备份和回滚状态。</p>
                        </div>
                        <button
                          type="button"
                          className="ghost-action-btn"
                          disabled={changesLoading}
                          onClick={() => void loadRecentChanges()}
                        >
                          {changesLoading ? "刷新中..." : "刷新"}
                        </button>
                      </div>
                      {changesError ? <p className="error">{changesError}</p> : null}
                      {changes.length > 0 ? (
                        <div className="change-history-list">
                          {changes.map((change) => (
                            <div key={change.id} className="change-history-item">
                              <div>
                                <div className="change-history-title">
                                  <strong>{change.id}</strong>
                                  <span className={`status-pill ${getChangeStatusClassName(change.status)}`}>
                                    {getChangeStatusLabel(change.status)}
                                  </span>
                                  {change.acceptance ? (
                                    <span
                                      className={`status-pill ${getAcceptanceStatusClassName(
                                        change.acceptance.status,
                                      )}`}
                                    >
                                      验收：{getAcceptanceStatusLabel(change.acceptance.status)}
                                    </span>
                                  ) : change.status === "completed" ? (
                                    <span className="status-pill status-plain">
                                      验收：{getAcceptanceFallbackLabel()}
                                    </span>
                                  ) : null}
                                </div>
                                <p className="muted">
                                  {change.sourcePlatform} → {change.targetPlatform} · {change.resources.length} 个资源 ·{" "}
                                  {change.createdAt}
                                </p>
                              </div>
                              <div className="change-history-actions">
                                <span className="status-pill status-plain">{change.changedFiles.length} changed</span>
                                <span className="status-pill status-plain">{change.backupFiles.length} backups</span>
                                {change.status === "completed" ? (
                                  <>
                                    <button
                                      type="button"
                                      className="ghost-action-btn"
                                      disabled={
                                        acceptanceRerunChangeId !== null || rollbackLoadingId === change.id
                                      }
                                      onClick={() => void handleRerunAcceptance(change.id)}
                                    >
                                      {acceptanceRerunChangeId === change.id ? "验收中..." : "重新验收"}
                                    </button>
                                    <button
                                      type="button"
                                      className="ghost-action-btn"
                                      disabled={rollbackLoadingId === change.id}
                                      onClick={() => void rollbackMigrationChange(change.id)}
                                    >
                                      {rollbackLoadingId === change.id ? "回滚中..." : "回滚"}
                                    </button>
                                  </>
                                ) : null}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="empty-card compact-empty">
                          <p>暂无迁移变更记录。</p>
                        </div>
                      )}
                    </div>

                    <div className="migration-layout">
                      <div className="migration-resource-panel">
                        <div className="subsection-heading">源资源</div>
                        {migrationItems.length > 0 ? (
                          <div className="table-shell">
                            <table className="settings-table primary-table">
                              <thead>
                                <tr>
                                  <th>选择</th>
                                  <th>{getMigrationKindLabel(migrationKind)}</th>
                                  <th>位置</th>
                                  <th>目标状态</th>
                                  <th>
                                    {migrationKind === "skill"
                                      ? "配置要求"
                                      : migrationKind === "mcp"
                                        ? "配置引用"
                                        : "可迁移子资源"}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {migrationItems.map((item) => {
                                  const manualSummary =
                                    item.kind === "skill"
                                      ? skillManualRequirementSummaryById.get(item.id) ??
                                        EMPTY_MANUAL_REQUIREMENT_SUMMARY
                                      : EMPTY_MANUAL_REQUIREMENT_SUMMARY;
                                  const relatedSkillCount =
                                    item.kind === "mcp" ? mcpSkillsById.get(item.id)?.length ?? 0 : 0;
                                  const itemState = migrationItemStateById.get(item.id);
                                  const pluginRelatedResources = itemState?.pluginRelatedResources ?? [];
                                  const pluginMigratableResources = itemState?.pluginMigratableResources ?? [];
                                  const isSelectable = itemState?.selectable ?? false;
                                  const targetPresence = getTargetPresence(item);

                                  return (
                                    <tr
                                      key={item.id}
                                      className={[
                                        selectedMigrationItemIdSet.has(item.id) ? "row-active" : "",
                                        isSelectable ? "" : "row-disabled",
                                      ]
                                        .filter(Boolean)
                                        .join(" ")}
                                      onClick={() => toggleMigrationItem(item.id)}
                                      aria-disabled={!isSelectable}
                                    >
                                      <td className="migration-select-cell">
                                        <input
                                          type="checkbox"
                                          name="migration-item"
                                          disabled={!isSelectable}
                                          checked={selectedMigrationItemIdSet.has(item.id)}
                                          onClick={(event) => event.stopPropagation()}
                                          onChange={() => toggleMigrationItem(item.id)}
                                        />
                                      </td>
                                      <td>{item.name}</td>
                                      <td>{item.location}</td>
                                      <td className="status-cell migration-status-cell">
                                        {targetPresence === "checking" ? (
                                          <span className="status-pill status-plain">检查中</span>
                                        ) : targetPresence === "exists" ? (
                                          <span className="status-pill status-secret">目标已有</span>
                                        ) : item.kind === "plugin" && pluginMigratableResources.length === 0 ? (
                                          <span className="status-pill status-secret">仅查看</span>
                                        ) : (
                                          <span className="status-pill status-success">
                                            {item.kind === "plugin" ? "子资源可接入" : "可接入"}
                                          </span>
                                        )}
                                      </td>
                                      <td className="migration-meta-cell">
                                        {item.kind === "skill" ? (
                                          manualSummary.requirements.length > 0 ? (
                                            <span
                                              className={`status-pill ${
                                                manualSummary.configuredCount === manualSummary.requirements.length
                                                  ? "status-success"
                                                  : "status-secret"
                                              }`}
                                            >
                                              {manualSummary.configuredCount}/{manualSummary.requirements.length} 已配置
                                            </span>
                                          ) : (
                                            <span className="status-pill status-plain">无必配</span>
                                          )
                                        ) : item.kind === "plugin" ? (
                                          <div className="migration-mcp-meta">
                                            <span className="status-pill status-plain">
                                              {pluginRelatedResources.filter((resource) => resource.kind === "skill").length} 技能 /{" "}
                                              {pluginRelatedResources.filter((resource) => resource.kind === "mcp").length} MCP
                                            </span>
                                            <span
                                              className={`status-pill ${
                                                pluginMigratableResources.length > 0 ? "status-success" : "status-secret"
                                              }`}
                                            >
                                              可迁移 {pluginMigratableResources.length}
                                            </span>
                                            {pluginRelatedResources.length > 0 ? (
                                              <div className="related-skill-list">
                                                {pluginRelatedResources
                                                  .slice(0, RELATED_RESOURCE_PREVIEW_LIMIT)
                                                  .map((resource) => (
                                                    <span key={resource.id} className="related-skill-chip">
                                                      {resource.kind === "mcp" ? "MCP · " : "Skill · "}
                                                      {resource.name}
                                                    </span>
                                                  ))}
                                                {pluginRelatedResources.length > RELATED_RESOURCE_PREVIEW_LIMIT ? (
                                                  <span className="related-skill-chip related-skill-chip-more">
                                                    +{pluginRelatedResources.length - RELATED_RESOURCE_PREVIEW_LIMIT}
                                                  </span>
                                                ) : null}
                                              </div>
                                            ) : null}
                                          </div>
                                        ) : (
                                          <div className="migration-mcp-meta">
                                            <span className="muted">{item.rawConfigRef ?? "-"}</span>
                                            {relatedSkillCount > 0 ? (
                                              <span className="status-pill status-secret">
                                                附带 {relatedSkillCount} 个技能
                                              </span>
                                            ) : null}
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <div className="empty-card compact-empty">
                            <p>当前平台暂无可迁移的{getMigrationKindLabel(migrationKind)}。</p>
                          </div>
                        )}
                      </div>

                      <div className="migration-plan-panel">
                        <div className="subsection-heading">迁移预览</div>
                        {migrationPlans.length > 0 ? (
                          <div className="migration-plan-list">
                            {migrationPlans.map((plan) => (
                              <div key={`${plan.kind}:${plan.itemId}`} className="migration-plan-box">
                                <div className="detail-row">
                                  <strong>{plan.itemName}</strong>
                                  <span
                                    className={`status-pill ${
                                      plan.conflicts.length > 0 ? "status-failed" : "status-success"
                                    }`}
                                  >
                                    {plan.conflicts.length > 0 ? "有冲突" : "可迁移"}
                                  </span>
                                </div>
                                <div className="detail-list">
                                  <div className="detail-item">
                                    <span className="detail-key">源平台</span>
                                    <span className="detail-value">{plan.sourcePlatform}</span>
                                  </div>
                                  <div className="detail-item">
                                    <span className="detail-key">目标</span>
                                    <span className="detail-value">{plan.targetPlatform}</span>
                                  </div>
                                  <div className="detail-item">
                                    <span className="detail-key">创建</span>
                                    <span className="detail-value">
                                      {plan.filesToCreate.length > 0 ? plan.filesToCreate.join("\n") : "-"}
                                    </span>
                                  </div>
                                  <div className="detail-item">
                                    <span className="detail-key">修改</span>
                                    <span className="detail-value">
                                      {plan.filesToModify.length > 0 ? plan.filesToModify.join("\n") : "-"}
                                    </span>
                                  </div>
                                </div>
                                {plan.conflicts.length > 0 ? (
                                  <div className="migration-message migration-message-error">
                                    {plan.conflicts.join("；")}
                                  </div>
                                ) : null}
                                {plan.warnings.length > 0 ? (
                                  <div className="migration-message migration-message-warning">
                                    {plan.warnings.join("；")}
                                  </div>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <div className="empty-card compact-empty">
                            <p>勾选一个或多个源资源后生成迁移预览。</p>
                          </div>
                        )}
                      </div>
                    </div>
                  </section>
                ) : null}
              </div>

              {currentSection !== "health" &&
              currentSection !== "graph" &&
              currentSection !== "secrets" &&
              currentSection !== "migration" ? (
                <aside className="inspector-column">
                  <section className="content-card inspector-card">
                    <div className="card-header">
                      <div>
                        <h2 className="card-title">检查器</h2>
                        <p className="card-subtitle">查看当前资源与配置状态</p>
                      </div>
                    </div>

                    {!selectedResource ? (
                      <div className="empty-card compact-empty inspector-empty">
                        <p>请选择一个插件、MCP 或技能查看详情。</p>
                      </div>
                    ) : (
                      <div className="inspector-stack">
                        <div className="inspector-panel">
                          <div className="detail-row">
                            <strong>{selectedResource.name}</strong>
                            <span
                              className={`status-pill ${selectedResource.enabled ? "status-success" : "status-failed"}`}
                            >
                              {selectedResource.enabled ? "已启用" : "未启用"}
                            </span>
                          </div>
                          <div className="detail-list">
                            {selectedResource.kind === "skill" || selectedResource.kind === "plugin" ? (
                              <div className="detail-item">
                                <span className="detail-key">
                                  {selectedResource.kind === "plugin" ? "说明" : "功能"}
                                </span>
                                <span className="detail-value">
                                  {selectedResource.description ??
                                    (selectedResource.kind === "plugin" ? "暂无插件说明" : "暂无功能说明")}
                                </span>
                              </div>
                            ) : null}
                            <div className="detail-item">
                              <span className="detail-key">路径</span>
                              <span className="detail-value">{selectedResource.location}</span>
                            </div>
                            {selectedResource.kind === "skill" ? (
                              <div className="detail-item">
                                <span className="detail-key">归属</span>
                                <span className="detail-value">
                                  {selectedSkillGroup?.label ?? "通用技能"}
                                </span>
                              </div>
                            ) : null}
                            {selectedResource.kind === "skill" ? (
                              <div className="detail-item">
                                <span className="detail-key">来源</span>
                                <span className="detail-value">
                                  {getSkillSourceLabel(selectedResource, selectedPlatform?.id ?? null)}
                                </span>
                              </div>
                            ) : null}
                            {selectedResource.kind === "plugin" ? (
                              <div className="detail-item">
                                <span className="detail-key">来源</span>
                                <span className="detail-value">
                                  {getPluginSourceLabel(selectedResource)}
                                </span>
                              </div>
                            ) : null}
                            {selectedResource.rawConfigRef ? (
                              <div className="detail-item">
                                <span className="detail-key">配置引用</span>
                                <span className="detail-value">{selectedResource.rawConfigRef}</span>
                              </div>
                            ) : null}
                          </div>
                        </div>

                        {selectedResource.kind === "mcp" ? (
                          <div className="inspector-panel">
                            <div className="subsection-heading">关联技能</div>
                            {selectedMcpSkills.length > 0 ? (
                              <div className="table-shell compact-table-shell">
                                <table className="settings-table compact-table">
                                  <thead>
                                    <tr>
                                      <th>技能</th>
                                      <th>功能简介</th>
                                      <th>手工必配</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {selectedMcpSkills.map((skill) => {
                                      const manualSummary =
                                        skillManualRequirementSummaryById.get(skill.id) ??
                                        EMPTY_MANUAL_REQUIREMENT_SUMMARY;
                                      const requirementTotal = manualSummary.requirements.length;

                                      return (
                                        <tr
                                          key={skill.id}
                                          className={selectedResourceId === skill.id ? "row-active" : ""}
                                          onClick={() => setSelectedResourceId(skill.id)}
                                        >
                                          <td>{skill.name}</td>
                                          <td className="skill-description-cell">
                                            {skill.description ?? "暂无功能说明"}
                                          </td>
                                          <td className="status-cell">
                                            {requirementTotal > 0 ? (
                                              <span
                                                className={`status-pill ${
                                                  manualSummary.configuredCount === requirementTotal
                                                    ? "status-success"
                                                    : "status-secret"
                                                }`}
                                              >
                                                {manualSummary.configuredCount}/{requirementTotal} 已配置
                                              </span>
                                            ) : (
                                              <span className="status-pill status-plain">无必配</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <p className="muted">当前 MCP 暂无归属技能。</p>
                            )}
                          </div>
                        ) : null}

                        {selectedResource.kind === "plugin" ? (
                          <div className="inspector-panel">
                            <div className="subsection-heading">插件子资源</div>
                            {selectedPluginSkills.length + selectedPluginMcps.length > 0 ? (
                              <div className="table-shell compact-table-shell">
                                <table className="settings-table compact-table">
                                  <thead>
                                    <tr>
                                      <th>类型</th>
                                      <th>名称</th>
                                      <th>功能/说明</th>
                                      <th>状态</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {selectedPluginMcps.map((mcp) => (
                                      <tr
                                        key={mcp.id}
                                        className={selectedResourceId === mcp.id ? "row-active" : ""}
                                        onClick={() => setSelectedResourceId(mcp.id)}
                                      >
                                        <td>
                                          <span className="status-pill status-plain">MCP</span>
                                        </td>
                                        <td>{mcp.name}</td>
                                        <td className="skill-description-cell">
                                          {mcp.description ?? mcp.rawConfigRef ?? "暂无说明"}
                                        </td>
                                        <td className="status-cell">
                                          <span className="status-pill status-success">已关联</span>
                                        </td>
                                      </tr>
                                    ))}
                                    {selectedPluginSkills.map((skill) => {
                                      const manualSummary =
                                        skillManualRequirementSummaryById.get(skill.id) ??
                                        EMPTY_MANUAL_REQUIREMENT_SUMMARY;
                                      const requirementTotal = manualSummary.requirements.length;

                                      return (
                                        <tr
                                          key={skill.id}
                                          className={selectedResourceId === skill.id ? "row-active" : ""}
                                          onClick={() => setSelectedResourceId(skill.id)}
                                        >
                                          <td>
                                            <span className="status-pill status-plain">Skill</span>
                                          </td>
                                          <td>{skill.name}</td>
                                          <td className="skill-description-cell">
                                            {skill.description ?? "暂无功能说明"}
                                          </td>
                                          <td className="status-cell">
                                            {requirementTotal > 0 ? (
                                              <span
                                                className={`status-pill ${
                                                  manualSummary.configuredCount === requirementTotal
                                                    ? "status-success"
                                                    : "status-secret"
                                                }`}
                                              >
                                                {manualSummary.configuredCount}/{requirementTotal} 已配置
                                              </span>
                                            ) : (
                                              <span className="status-pill status-plain">无必配</span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            ) : (
                              <p className="muted">当前插件没有可归属展示的 MCP 或技能。</p>
                            )}
                          </div>
                        ) : null}

                        {selectedResource.kind === "skill" ? (
                          <div className="inspector-panel">
                            <div className="subsection-heading">配置要求</div>
                            {skillRequirementSections.manual.length > 0 ? (
                              <div className="table-shell compact-table-shell">
                                <table className="settings-table compact-table">
                                  <thead>
                                    <tr>
                                      <th>手工必配</th>
                                      <th>状态</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {selectedSkillManualSummary.requirements.map((item) => {
                                      const source = selectedSkillManualSummary.sourceByKey[item.key] ?? null;
                                      const configured = source !== null;
                                      const sourceLabel =
                                        source === "environment"
                                          ? "环境"
                                          : source === "config"
                                            ? "配置"
                                            : source === "mixed"
                                              ? "配置+环境"
                                              : "";

                                      return (
                                        <tr key={`manual:${item.key}`}>
                                          <td>{item.key}</td>
                                          <td className="status-cell">
                                            <span
                                              className={`status-pill ${configured ? "status-success" : "status-secret"}`}
                                            >
                                              {configured ? `已检测到（${sourceLabel}）` : "未检测到"}
                                            </span>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            ) : null}

                            {skillRequirementSections.automatic.length > 0 ? (
                              <div className="table-shell compact-table-shell">
                                <table className="settings-table compact-table">
                                  <thead>
                                    <tr>
                                      <th>自动处理</th>
                                      <th>说明</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {skillRequirementSections.automatic.map((item) => (
                                      <tr key={`automatic:${item.key}`}>
                                        <td>{item.key}</td>
                                        <td>由工具自动处理，无需手工配置</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : null}

                            {skillRequirementSections.optional.length > 0 ? (
                              <div className="table-shell compact-table-shell">
                                <table className="settings-table compact-table">
                                  <thead>
                                    <tr>
                                      <th>可选配置</th>
                                      <th>说明</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {skillRequirementSections.optional.map((item) => (
                                      <tr key={`optional:${item.key}`}>
                                        <td>{item.key}</td>
                                        <td>按需配置</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : null}
                          </div>
                        ) : null}

                        <div className="inspector-panel">
                          <div className="subsection-heading">关联配置</div>
                          {boundConfig.length > 0 ? (
                            <div className="table-shell compact-table-shell">
                              <table className="settings-table compact-table">
                                <thead>
                                  <tr>
                                    <th>Key</th>
                                    <th>预览值</th>
                                    <th>状态</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {boundConfig.map((entry) => (
                                    <tr key={`${entry.originFile}:${entry.key}`}>
                                      <td>{entry.key}</td>
                                      <td>{renderConfigValue(entry)}</td>
                                      <td className="status-cell">
                                        <span
                                          className={`status-pill ${entry.isSecret ? "status-secret" : "status-plain"}`}
                                        >
                                          {entry.isSecret ? "脱敏" : "明文"}
                                        </span>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          ) : (
                            <p className="muted">当前资源没有关联配置。</p>
                          )}
                        </div>
                      </div>
                    )}
                  </section>
                </aside>
              ) : null}
            </div>
          </>
        )}
      </section>
      {toast ? (
        <div
          className={`app-toast ${toast.type === "success" ? "app-toast-success" : "app-toast-error"}`}
          role={toast.type === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {toast.message}
        </div>
      ) : null}
    </main>
  );
}
