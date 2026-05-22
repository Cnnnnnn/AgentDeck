#!/usr/bin/env node

import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  ClaudeCodeAdapter,
  CodexAdapter,
  CursorAdapter,
  GlobalSkillsAdapter,
  WorkBuddyAdapter,
} from "@ai-platform-manager/adapters";
import {
  PlatformManager,
  type ConfigEntry,
  type ExtensionKind,
  type HealthReport,
  type PlatformDetailSnapshot,
  type ResourceGraph,
  type ResourceNode,
  type ResourceNodeKind,
} from "@ai-platform-manager/core";

const RESOURCE_NODE_KINDS: ResourceNodeKind[] = [
  "platform",
  "global_scope",
  "plugin",
  "mcp",
  "skill",
  "config",
  "secret",
];

type CliManager = Pick<
  PlatformManager,
  | "listPlatforms"
  | "listItems"
  | "getConfig"
  | "getResourceStats"
  | "getPlatformSnapshot"
  | "getPlatformHealth"
  | "getResourceGraph"
  | "buildMigrationPlan"
  | "migrate"
>;

interface CliOutput {
  log: (...args: unknown[]) => void;
  table: (tabularData: unknown, properties?: readonly string[]) => void;
}

interface RunCliDependencies {
  manager?: CliManager;
  stdout?: CliOutput;
}

interface GraphCommandArgs {
  platformId?: string;
  kindValue?: string;
}

function buildManager(): CliManager {
  return new PlatformManager([
    new CursorAdapter(),
    new CodexAdapter(),
    new GlobalSkillsAdapter(),
    new ClaudeCodeAdapter(),
    new WorkBuddyAdapter(),
  ]);
}

function printHelp(stdout: CliOutput) {
  stdout.log(`
AI Platform Manager CLI

Usage:
  pnpm cli platforms [--json]
  pnpm cli graph <platformId> [--json] [--kind <platform|global_scope|plugin|mcp|skill|config|secret>]
  pnpm cli items --platform <id> --kind <skill|mcp|plugin> [--json]
  pnpm cli config --platform <id> [--json]
  pnpm cli config-reveal --platform <id> --key <key> --origin-file <path> [--json]
  pnpm cli stats --platform <id> [--json]
  pnpm cli snapshot --platform <id> [--json]
  pnpm cli health --platform <id> [--json]
  pnpm cli migration-plan --source <id> --target <id> --kind <skill|mcp> --item <id> [--json]
  pnpm cli migration-apply --source <id> --target <id> --kind <skill|mcp> --item <id> [--json]

Examples:
  pnpm cli platforms
  pnpm cli graph cursor
  pnpm cli graph cursor --kind skill
  pnpm cli items --platform cursor --kind skill
  pnpm cli config --platform workbuddy --json
  pnpm cli config-reveal --platform workbuddy --key SEATALK_APP_SECRET --origin-file ~/.workbuddy/.env
  pnpm cli stats --platform codex
  pnpm cli snapshot --platform cursor --json
  pnpm cli health --platform cursor
  pnpm cli migration-plan --source cursor --target codex --kind skill --item skill-seatalk
`);
}

function readFlag(args: string[], ...names: string[]) {
  return names.some((name) => args.includes(name));
}

function readOption(args: string[], ...names: string[]) {
  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];
    if (token && names.includes(token)) {
      const value = args[index + 1];
      return value && !value.startsWith("-") ? value : undefined;
    }
  }

  return undefined;
}

function parseKind(value: string | undefined): ExtensionKind | undefined {
  if (!value) {
    return undefined;
  }

  if (value === "skill" || value === "skills") {
    return "skill";
  }

  if (value === "mcp" || value === "mcps") {
    return "mcp";
  }

  if (value === "plugin" || value === "plugins") {
    return "plugin";
  }

  return undefined;
}

function parseMigratableKind(value: string | undefined): Extract<ExtensionKind, "skill" | "mcp"> | undefined {
  const kind = parseKind(value);

  return kind === "skill" || kind === "mcp" ? kind : undefined;
}

function parseResourceNodeKind(value: string | undefined): ResourceNodeKind | undefined {
  if (!value) {
    return undefined;
  }

  return RESOURCE_NODE_KINDS.includes(value as ResourceNodeKind)
    ? (value as ResourceNodeKind)
    : undefined;
}

function fail(message: string): never {
  throw new Error(message);
}

function stripValueRaw<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripValueRaw(item)) as T;
  }

  if (value && typeof value === "object") {
    const sanitizedEntries = Object.entries(value)
      .filter(([key]) => key !== "valueRaw")
      .map(([key, nestedValue]) => [key, stripValueRaw(nestedValue)]);

    return Object.fromEntries(sanitizedEntries) as T;
  }

  return value;
}

function printJson(value: unknown, stdout: CliOutput) {
  stdout.log(JSON.stringify(value, null, 2));
}

function sanitizeConfigEntry(entry: ConfigEntry): ConfigEntry {
  return {
    key: entry.key,
    valuePreview: entry.valuePreview,
    valueSource: entry.valueSource,
    isSecret: entry.isSecret,
    secretType: entry.secretType,
    originFile: entry.originFile,
  };
}

function sanitizePlatformSnapshot(snapshot: PlatformDetailSnapshot): PlatformDetailSnapshot {
  return {
    ...snapshot,
    config: snapshot.config.map(sanitizeConfigEntry),
  };
}

function readGraphCommandArgs(args: string[]): GraphCommandArgs {
  const positionalPlatformIds: string[] = [];
  let platformFlagValue: string | undefined;
  let kindValue: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const token = args[index];

    if (!token) {
      continue;
    }

    if (token === "--platform" || token === "-p") {
      const nextToken = args[index + 1];
      if (!nextToken || nextToken.startsWith("-")) {
        fail("Missing --platform <id>.");
      }

      platformFlagValue = nextToken;
      index += 1;
      continue;
    }

    if (token === "--kind" || token === "-k") {
      const nextToken = args[index + 1];
      if (!nextToken || nextToken.startsWith("-")) {
        fail("Missing --kind <kind>.");
      }

      kindValue = nextToken;
      index += 1;
      continue;
    }

    if (token === "--json") {
      continue;
    }

    if (token.startsWith("-")) {
      fail(`Unknown graph option: ${token}.`);
    }

    positionalPlatformIds.push(token);
  }

  if (positionalPlatformIds.length > 1) {
    fail(
      `Multiple graph platform ids provided: ${positionalPlatformIds.join(", ")}.`,
    );
  }

  const positionalPlatformId = positionalPlatformIds[0];

  if (
    positionalPlatformId &&
    platformFlagValue &&
    positionalPlatformId !== platformFlagValue
  ) {
    fail(
      `Conflicting graph platform ids: positional '${positionalPlatformId}' does not match --platform '${platformFlagValue}'.`,
    );
  }

  return {
    platformId: positionalPlatformId ?? platformFlagValue,
    kindValue,
  };
}

function countGraphNodeKinds(graph: ResourceGraph): Record<ResourceNodeKind, number> {
  const counts = Object.fromEntries(
    RESOURCE_NODE_KINDS.map((kind) => [kind, 0]),
  ) as Record<ResourceNodeKind, number>;

  for (const node of graph.nodes) {
    counts[node.kind] += 1;
  }

  return counts;
}

function printGraphWarnings(graph: ResourceGraph, stdout: CliOutput) {
  stdout.log("Warnings:");

  if (graph.warnings.length === 0) {
    stdout.log("  none");
    return;
  }

  for (const warning of graph.warnings) {
    const nodeSummary = warning.nodeIds.length > 0 ? ` [${warning.nodeIds.join(", ")}]` : "";
    stdout.log(`  - ${warning.code}: ${warning.message}${nodeSummary}`);
  }
}

function printFilteredNodeSummary(
  graph: ResourceGraph,
  kind: ResourceNodeKind,
  stdout: CliOutput,
) {
  const matchingNodes = graph.nodes.filter((node) => node.kind === kind);
  stdout.log(`Filtered Nodes (${kind}): ${matchingNodes.length}`);

  if (matchingNodes.length === 0) {
    return;
  }

  stdout.table(
    matchingNodes.map((node: ResourceNode) => ({
      id: node.id,
      name: node.name,
      source: node.source,
      enabled:
        typeof node.enabled === "boolean" ? (node.enabled ? "yes" : "no") : "",
      location: node.location ?? "",
    })),
  );
}

function printGraphSummary(
  graph: ResourceGraph,
  stdout: CliOutput,
  kind?: ResourceNodeKind,
) {
  const kindCounts = countGraphNodeKinds(graph);

  stdout.log("Resource Graph Summary");
  stdout.log(`Platform: ${graph.platformId}`);
  stdout.log(`Generated At: ${graph.generatedAt}`);
  stdout.log(
    `Totals: nodes=${graph.stats.totalNodeCount} edges=${graph.stats.totalEdgeCount} warnings=${graph.stats.totalWarningCount}`,
  );
  stdout.log(
    `Kinds: platform=${kindCounts.platform} global_scope=${kindCounts.global_scope} plugin=${kindCounts.plugin} mcp=${kindCounts.mcp} skill=${kindCounts.skill} config=${kindCounts.config} secret=${kindCounts.secret}`,
  );

  if (kind) {
    printFilteredNodeSummary(graph, kind, stdout);
  }

  printGraphWarnings(graph, stdout);
}

function printHealthSummary(report: HealthReport, stdout: CliOutput) {
  stdout.table([
    {
      platform: report.platformId,
      score: report.summary.score,
      blockers: report.summary.blockerCount,
      warnings: report.summary.warningCount,
      suggestions: report.summary.suggestionCount,
      healthy: report.summary.healthyCount,
    },
  ]);
}

export async function runCli(
  rawArgs: string[] = process.argv.slice(2),
  dependencies: RunCliDependencies = {},
) {
  const stdout = dependencies.stdout ?? console;
  const normalizedArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const [command, ...args] = normalizedArgs;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printHelp(stdout);
    return;
  }

  const outputJson = readFlag(args, "--json");
  const manager = dependencies.manager ?? buildManager();

  if (command === "graph") {
    const graphArgs = readGraphCommandArgs(args);
    const kindValue = graphArgs.kindValue;
    const kind = parseResourceNodeKind(kindValue);
    const platformId = graphArgs.platformId;

    if (!platformId) {
      fail("Missing <platformId>.");
    }

    if (kindValue && !kind) {
      fail(
        `Invalid --kind '${kindValue}'. Expected one of: ${RESOURCE_NODE_KINDS.join(", ")}.`,
      );
    }

    const graph = stripValueRaw(await manager.getResourceGraph(platformId));

    if (outputJson) {
      printJson(graph, stdout);
      return;
    }

    printGraphSummary(graph, stdout, kind);
    return;
  }

  if (command === "platforms") {
    const platforms = await manager.listPlatforms();

    if (outputJson) {
      printJson(platforms, stdout);
      return;
    }

    const statsById = new Map(
      await Promise.all(
        platforms.map(async (platform) => {
          try {
            const stats = await manager.getResourceStats(platform.id);
            return [platform.id, stats] as const;
          } catch {
            return [
              platform.id,
          {
            skills: { enabled: 0, discoverable: 0 },
            mcps: { enabled: 0, discoverable: 0 },
            plugins: { enabled: 0, discoverable: 0 },
          },
            ] as const;
          }
        }),
      ),
    );

    stdout.table(
      platforms.map((platform) => {
        const stats = statsById.get(platform.id);
        return {
          id: platform.id,
          name: platform.name,
          status: platform.status,
          skills: stats ? `${stats.skills.enabled}/${stats.skills.discoverable}` : "0/0",
          mcps: stats ? `${stats.mcps.enabled}/${stats.mcps.discoverable}` : "0/0",
          plugins: stats ? `${stats.plugins.enabled}/${stats.plugins.discoverable}` : "0/0",
          configLocations: platform.configLocations.length,
        };
      }),
    );
    return;
  }

  if (command === "migration-plan" || command === "migration-apply") {
    const sourcePlatform = readOption(args, "--source", "--source-platform");
    const targetPlatform = readOption(args, "--target", "--target-platform");
    const kind = parseMigratableKind(readOption(args, "--kind", "-k"));
    const itemId = readOption(args, "--item", "--item-id");

    if (!sourcePlatform) {
      fail("Missing --source <id>.");
    }

    if (!targetPlatform) {
      fail("Missing --target <id>.");
    }

    if (!kind) {
      fail("Missing or invalid --kind <skill|mcp>.");
    }

    if (!itemId) {
      fail("Missing --item <id>.");
    }

    const request = {
      sourcePlatform,
      targetPlatform,
      kind,
      itemId,
    };

    if (command === "migration-plan") {
      const plan = await manager.buildMigrationPlan(request);
      if (outputJson) {
        printJson(plan, stdout);
        return;
      }

      stdout.table([
        {
          source: plan.sourcePlatform,
          target: plan.targetPlatform,
          kind: plan.kind,
          item: plan.itemName,
          create: plan.filesToCreate.join("\n"),
          modify: plan.filesToModify.join("\n"),
          conflicts: plan.conflicts.join("\n"),
          warnings: plan.warnings.join("\n"),
        },
      ]);
      return;
    }

    const result = await manager.migrate(request);
    if (outputJson) {
      printJson(result, stdout);
      return;
    }

    stdout.table([
      {
        success: result.success ? "yes" : "no",
        summary: result.summary,
        changedFiles: result.changedFiles.join("\n"),
      },
    ]);
    return;
  }

  const platformId = readOption(args, "--platform", "-p");

  if (!platformId) {
    fail("Missing --platform <id>.");
  }

  if (command === "items") {
    const kind = parseKind(readOption(args, "--kind", "-k"));
    if (!kind) {
      fail("Missing or invalid --kind <skill|mcp|plugin>.");
    }

    const items = await manager.listItems(platformId, kind);
    if (outputJson) {
      printJson(items, stdout);
      return;
    }

    stdout.table(
      items.map((item) => ({
        name: item.name,
        enabled: item.enabled ? "yes" : "no",
        ownerMcp: item.ownerMcp ?? "",
        source: item.source,
        ref: item.rawConfigRef ?? "",
        requiredConfig: item.configRequirements?.length ?? 0,
        description: item.description ?? "",
      })),
    );
    return;
  }

  if (command === "config") {
    const entries = await manager.getConfig(platformId);
    const safeEntries = entries.map(sanitizeConfigEntry);

    if (outputJson) {
      printJson(safeEntries, stdout);
      return;
    }

    stdout.table(
      safeEntries.map((entry) => ({
        key: entry.key,
        preview: entry.valuePreview,
        source: entry.valueSource,
        secret: entry.isSecret ? "yes" : "no",
        originFile: entry.originFile,
      })),
    );
    return;
  }

  if (command === "config-reveal") {
    const key = readOption(args, "--key");
    const originFile = readOption(args, "--origin-file", "--originFile");

    if (!key) {
      fail("Missing --key <key>.");
    }

    if (!originFile) {
      fail("Missing --origin-file <path>.");
    }

    const entries = await manager.getConfig(platformId);
    const entry = entries.find(
      (candidate) => candidate.key === key && candidate.originFile === originFile,
    );

    if (!entry) {
      fail("Config entry not found.");
    }

    if (!entry.isSecret || !entry.valueRaw) {
      fail("Config entry has no protected raw value.");
    }

    const result = {
      key: entry.key,
      originFile: entry.originFile,
      valueRaw: entry.valueRaw,
    };

    if (outputJson) {
      printJson(result, stdout);
      return;
    }

    stdout.table([result]);
    return;
  }

  if (command === "stats") {
    const stats = await manager.getResourceStats(platformId);
    if (outputJson) {
      printJson(stats, stdout);
      return;
    }

    stdout.table([
      {
        platform: platformId,
        skills: `${stats.skills.enabled}/${stats.skills.discoverable}`,
        mcps: `${stats.mcps.enabled}/${stats.mcps.discoverable}`,
        plugins: `${stats.plugins.enabled}/${stats.plugins.discoverable}`,
      },
    ]);
    return;
  }

  if (command === "snapshot") {
    const snapshot = sanitizePlatformSnapshot(
      stripValueRaw(await manager.getPlatformSnapshot(platformId)),
    );

    if (outputJson) {
      printJson(snapshot, stdout);
      return;
    }

    stdout.table([
      {
        platform: snapshot.platform.name,
        status: snapshot.platform.status,
        skills: `${snapshot.stats.skills.enabled}/${snapshot.stats.skills.discoverable}`,
        mcps: `${snapshot.stats.mcps.enabled}/${snapshot.stats.mcps.discoverable}`,
        plugins: `${snapshot.stats.plugins.enabled}/${snapshot.stats.plugins.discoverable}`,
        config: snapshot.config.length,
        generatedAt: snapshot.generatedAt,
      },
    ]);
    return;
  }

  if (command === "health") {
    const report = await manager.getPlatformHealth(platformId);

    if (outputJson) {
      printJson(report, stdout);
      return;
    }

    printHealthSummary(report, stdout);
    return;
  }

  fail(`Unknown command: ${command}`);
}

async function main() {
  try {
    await runCli();
  } catch (error) {
    if (error instanceof Error) {
      console.error(`Error: ${error.message}`);
    } else {
      console.error(`Error: ${String(error)}`);
    }

    process.exit(1);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  void main();
}
