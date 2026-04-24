#!/usr/bin/env node

import process from "node:process";
import {
  ClaudeCodeAdapter,
  CodexAdapter,
  CursorAdapter,
  GlobalSkillsAdapter,
  WorkBuddyAdapter,
} from "@ai-platform-manager/adapters";
import { PlatformManager, type ConfigEntry, type ExtensionKind } from "@ai-platform-manager/core";

function buildManager() {
  return new PlatformManager([
    new CursorAdapter(),
    new CodexAdapter(),
    new GlobalSkillsAdapter(),
    new ClaudeCodeAdapter(),
    new WorkBuddyAdapter(),
  ]);
}

function printHelp() {
  console.log(`
AI Platform Manager CLI

Usage:
  pnpm cli platforms [--json]
  pnpm cli items --platform <id> --kind <skill|mcp|plugin> [--json]
  pnpm cli config --platform <id> [--json]
  pnpm cli config-reveal --platform <id> --key <key> --origin-file <path> [--json]
  pnpm cli stats --platform <id> [--json]
  pnpm cli migration-plan --source <id> --target <id> --kind <skill|mcp> --item <id> [--json]
  pnpm cli migration-apply --source <id> --target <id> --kind <skill|mcp> --item <id> [--json]

Examples:
  pnpm cli platforms
  pnpm cli items --platform cursor --kind skill
  pnpm cli config --platform workbuddy --json
  pnpm cli config-reveal --platform workbuddy --key SEATALK_APP_SECRET --origin-file ~/.workbuddy/.env
  pnpm cli stats --platform codex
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
      return args[index + 1];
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

function fail(message: string): never {
  throw new Error(message);
}

function printJson(value: unknown) {
  console.log(JSON.stringify(value, null, 2));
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

async function run() {
  const rawArgs = process.argv.slice(2);
  const normalizedArgs = rawArgs[0] === "--" ? rawArgs.slice(1) : rawArgs;
  const [command, ...args] = normalizedArgs;

  if (!command || command === "--help" || command === "-h" || command === "help") {
    printHelp();
    return;
  }

  const outputJson = readFlag(args, "--json");
  const manager = buildManager();

  if (command === "platforms") {
    const platforms = await manager.listPlatforms();

    if (outputJson) {
      printJson(platforms);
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

    console.table(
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
        printJson(plan);
        return;
      }

      console.table([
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
      printJson(result);
      return;
    }

    console.table([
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
      printJson(items);
      return;
    }

    console.table(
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
      printJson(safeEntries);
      return;
    }

    console.table(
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
      printJson(result);
      return;
    }

    console.table([result]);
    return;
  }

  if (command === "stats") {
    const stats = await manager.getResourceStats(platformId);
    if (outputJson) {
      printJson(stats);
      return;
    }

    console.table([
      {
        platform: platformId,
        skills: `${stats.skills.enabled}/${stats.skills.discoverable}`,
        mcps: `${stats.mcps.enabled}/${stats.mcps.discoverable}`,
        plugins: `${stats.plugins.enabled}/${stats.plugins.discoverable}`,
      },
    ]);
    return;
  }

  fail(`Unknown command: ${command}`);
}

run().catch((error) => {
  if (error instanceof Error) {
    console.error(`Error: ${error.message}`);
  } else {
    console.error(`Error: ${String(error)}`);
  }

  process.exit(1);
});
