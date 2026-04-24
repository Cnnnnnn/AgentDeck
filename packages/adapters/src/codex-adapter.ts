import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { ExtensionItem, Platform } from "@ai-platform-manager/core";

import { CursorAdapter } from "./cursor-adapter.js";
import { flattenConfigEntries } from "./shared/config-entries.js";
import {
  buildEnvironmentConfigEntries,
  collectSkillConfigKeys,
} from "./shared/environment-config-entries.js";
import { expandHome } from "./shared/expand-home.js";
import { parseJsonc } from "./shared/parse-jsonc.js";
import {
  formatTomlKeySegment,
  parseTomlLite,
} from "./shared/parse-toml-lite.js";
import { findDirectoriesByName } from "./shared/directory-discovery.js";
import { scanSkillItems } from "./shared/scan-skill-items.js";

export const DEFAULT_CODEX_PATHS = [
  `${process.env.HOME ?? ""}/.codex`,
  `${process.env.HOME ?? ""}/Library/Application Support/Codex`,
] as const;

const SUPPORTED_CAPABILITIES: Platform["supportedCapabilities"] = [
  "skills",
  "mcps",
  "plugins",
  "config",
  "apply",
];

const DEFAULT_CODEX_DEFINITION = {
  id: "codex",
  name: "Codex",
  binaryName: "codex",
  configLocations: DEFAULT_CODEX_PATHS,
  supportedCapabilities: SUPPORTED_CAPABILITIES,
  notImplementedMessage: "CodexAdapter apply flow is not implemented yet.",
};

const CODEX_SKILL_DIRECTORIES = [
  `${process.env.HOME ?? ""}/.codex/skills`,
] as const;

const CODEX_PLUGIN_CACHE_ROOT = `${process.env.HOME ?? ""}/.codex/plugins/cache`;

const SKILL_DISCOVERY_MAX_DEPTH = 6;

export class CodexAdapter extends CursorAdapter {
  protected override get definition() {
    return DEFAULT_CODEX_DEFINITION;
  }

  protected override get skillsDirectory(): string | null {
    return `${process.env.HOME ?? ""}/.codex/skills`;
  }

  protected override get configFile(): string | null {
    return `${process.env.HOME ?? ""}/.codex/config.toml`;
  }

  protected override get targetMcpConfigFile(): string | null {
    return expandHome(this.configFile ?? "");
  }

  protected override get discoverableSkillRoots(): string[] {
    return [
      ...CODEX_SKILL_DIRECTORIES.map((pathValue) => expandHome(pathValue)),
      ...this.sharedSkillsDirectories.map((pathValue) => expandHome(pathValue)),
    ];
  }

  protected override get discoverableMcpRoots(): string[] {
    return [expandHome(`${process.env.HOME ?? ""}/.codex`)];
  }

  protected override async listSkillItems(): Promise<ExtensionItem[]> {
    const rootDirectories = this.skillDirectories;
    const pluginSkillDirectories = await this.findPluginSkillDirectories(expandHome(CODEX_PLUGIN_CACHE_ROOT));
    const allDirectories = [
      ...rootDirectories,
      ...pluginSkillDirectories.map((pathValue) => ({
        path: pathValue,
        idPrefix: "plugin",
      })),
    ];
    const uniqueByLocation = new Set<string>();
    const collected: Array<{ item: ExtensionItem; idPrefix: string }> = [];

    for (const directory of allDirectories) {
      const items = await scanSkillItems(directory.path, this.deps);

      for (const item of items) {
        const locationKey = item.location.toLowerCase();
        if (uniqueByLocation.has(locationKey)) {
          continue;
        }

        uniqueByLocation.add(locationKey);
        collected.push({ item, idPrefix: directory.idPrefix });
      }
    }

    const mergedCandidates = this.filterSharedDuplicateSkills(collected);
    const usedIds = new Set<string>();
    const merged = mergedCandidates.map((entry) => ({
      ...entry.item,
      id: this.buildCodexSkillId(entry.item.id, entry.item.name, entry.idPrefix, usedIds),
    }));

    return merged.sort(
      (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
    );
  }

  protected override async listMcpItems() {
    const config = await this.readTomlConfig();
    const mcpServers = getRecord(config.mcp_servers);

    return Object.keys(mcpServers)
      .sort((left, right) => left.localeCompare(right))
      .map((name) => ({
        id: name,
        kind: "mcp" as const,
        name,
        source: "config",
        location: expandHome(this.configFile ?? ""),
        enabled: true,
        rawConfigRef: `mcp_servers.${formatTomlKeySegment(name)}`,
      }));
  }

  protected override async listPluginItems(): Promise<ExtensionItem[]> {
    const pluginManifestFiles = (await this.scanFilesByName(
      expandHome(CODEX_PLUGIN_CACHE_ROOT),
      "plugin.json",
    )).filter((filePath) => normalizePath(filePath).includes("/.codex-plugin/plugin.json"));
    const plugins = new Map<string, ExtensionItem>();

    for (const manifestFile of pluginManifestFiles) {
      const segments = getCodexPluginSegments(expandHome(CODEX_PLUGIN_CACHE_ROOT), manifestFile);
      if (!segments) {
        continue;
      }

      const [marketplaceName, pluginDirectoryName] = segments;
      const content = await this.deps.readFile(manifestFile);
      const parsed = content ? parseJsonc(content) : null;
      const metadata = isRecord(parsed) ? parsed : {};
      const interfaceMetadata = getRecord(metadata.interface);
      const manifestName = getStringValue(metadata.name) ?? pluginDirectoryName;
      const displayName = getStringValue(interfaceMetadata.displayName) ?? manifestName;
      const description =
        getStringValue(interfaceMetadata.shortDescription) ??
        getStringValue(metadata.description);
      const id = `plugin/${marketplaceName}/${pluginDirectoryName}`;

      if (plugins.has(id)) {
        continue;
      }

      plugins.set(id, {
        id,
        kind: "plugin",
        name: displayName,
        description,
        source: "plugin-cache",
        location: manifestFile,
        enabled: true,
        rawConfigRef: `plugins.${marketplaceName}.${pluginDirectoryName}`,
      });
    }

    return [...plugins.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  protected override async getConfigEntries() {
    const [config, skills] = await Promise.all([this.readTomlConfig(), this.listItems("skill")]);
    const entries = flattenConfigEntries(config, {
      originFile: expandHome(this.configFile ?? ""),
      valueSource: "config",
      formatSegment: formatTomlKeySegment,
    });

    entries.push(
      ...buildEnvironmentConfigEntries(
        collectSkillConfigKeys(skills),
        await this.collectEnvironmentConfigSources(),
      ),
    );

    return entries;
  }

  protected override async readTargetMcpServerNames(): Promise<Set<string>> {
    const names = new Set<string>();
    const config = await this.readTomlConfig();
    const mcpServers = getRecord(config.mcp_servers);

    for (const name of Object.keys(mcpServers)) {
      names.add(name.toLowerCase());
    }

    return names;
  }

  protected override async writeMigratedMcpServer(
    name: string,
    serverConfig: Record<string, unknown>,
  ): Promise<string> {
    const targetFile = this.targetMcpConfigFile;
    if (!targetFile) {
      throw new Error("Target platform does not support MCP migration.");
    }

    const content = await this.deps.readFile(targetFile);
    const normalizedContent = content?.trimEnd() ?? "";
    const nextContent = [
      normalizedContent,
      serializeCodexMcpServer(name, serverConfig),
    ]
      .filter((section) => section.length > 0)
      .join("\n\n");

    await mkdir(dirname(targetFile), { recursive: true });
    await writeFile(targetFile, `${nextContent}\n`, "utf8");

    return targetFile;
  }

  private async readTomlConfig(): Promise<Record<string, unknown>> {
    const configFile = expandHome(this.configFile ?? "");
    const content = await this.deps.readFile(configFile);

    if (!content) {
      return {};
    }

    return parseTomlLite(content);
  }

  protected override async getDiscoverableSkillCount(): Promise<number> {
    const rootDirectories = this.skillDirectories.map((directory) => directory.path);
    const pluginSkillDirectories = await this.findPluginSkillDirectories(expandHome(CODEX_PLUGIN_CACHE_ROOT));
    const allDirectories = [...rootDirectories, ...pluginSkillDirectories];
    const skillFiles = new Set<string>();

    for (const directory of allDirectories) {
      const files = await this.scanFilesByName(directory, "SKILL.md");
      for (const filePath of files) {
        skillFiles.add(filePath);
      }
    }

    return skillFiles.size;
  }

  private buildCodexSkillId(
    preferredId: string,
    fallbackName: string,
    idPrefix: string,
    usedIds: Set<string>,
  ): string {
    if (!usedIds.has(preferredId)) {
      usedIds.add(preferredId);
      return preferredId;
    }

    const base = `${idPrefix}/${fallbackName}`;
    let candidate = base;
    let suffix = 2;

    while (usedIds.has(candidate)) {
      candidate = `${base}-${suffix}`;
      suffix += 1;
    }

    usedIds.add(candidate);
    return candidate;
  }

  private async findPluginSkillDirectories(rootDirectory: string): Promise<string[]> {
    return findDirectoriesByName({
      rootDirectory,
      targetDirectoryName: "skills",
      maxDepth: SKILL_DISCOVERY_MAX_DEPTH,
      readDir: this.deps.readDir,
      stopTraversalWhenMatched: true,
    });
  }
}

function getRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  return {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getStringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizePath(pathValue: string): string {
  return pathValue.replace(/\\/gu, "/").replace(/\/+$/u, "").toLowerCase();
}

function getCodexPluginSegments(rootDirectory: string, manifestFile: string): [string, string] | null {
  const normalizedRoot = normalizePath(rootDirectory);
  const normalizedManifest = normalizePath(manifestFile);

  if (!normalizedManifest.startsWith(`${normalizedRoot}/`)) {
    return null;
  }

  const segments = manifestFile
    .slice(rootDirectory.length)
    .replace(/^[/\\]+/u, "")
    .split(/[\\/]/u)
    .filter((segment) => segment.length > 0);
  const marketplaceName = segments[0];
  const pluginName = segments[1];

  return marketplaceName && pluginName ? [marketplaceName, pluginName] : null;
}

function serializeCodexMcpServer(name: string, serverConfig: Record<string, unknown>): string {
  const lines = [`[mcp_servers.${formatTomlKeySegment(name)}]`];

  for (const [key, value] of Object.entries(serverConfig)) {
    lines.push(`${formatTomlKeySegment(key)} = ${serializeTomlValue(value)}`);
  }

  return lines.join("\n");
}

function serializeTomlValue(value: unknown): string {
  if (typeof value === "string") {
    return JSON.stringify(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => serializeTomlValue(item)).join(", ")}]`;
  }

  if (typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([key, nestedValue]) => `${formatTomlKeySegment(key)} = ${serializeTomlValue(nestedValue)}`,
    );

    return `{ ${entries.join(", ")} }`;
  }

  return JSON.stringify(String(value ?? ""));
}
