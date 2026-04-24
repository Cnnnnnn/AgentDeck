import { cp, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  BuildMigrationPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformResourceStats,
  PlatformAdapter,
} from "@ai-platform-manager/core";

import { flattenConfigEntries } from "./shared/config-entries.js";
import { detectBinary } from "./shared/detect-binary.js";
import { detectPath } from "./shared/detect-path.js";
import {
  findDirectoriesByName,
  findFilesByName,
  findFilesByPattern,
} from "./shared/directory-discovery.js";
import {
  buildEnvironmentConfigEntries,
  collectSkillConfigKeys,
  type EnvironmentLookupSource,
} from "./shared/environment-config-entries.js";
import { expandHome } from "./shared/expand-home.js";
import { parseEnvLikeVariables } from "./shared/parse-env-like.js";
import { parseJsonc } from "./shared/parse-jsonc.js";
import { parseTomlLite } from "./shared/parse-toml-lite.js";
import { scanSkillItems } from "./shared/scan-skill-items.js";

export const DEFAULT_PATHS = [
  "/Applications/Cursor.app",
  `${process.env.HOME ?? ""}/Library/Application Support/Cursor`,
] as const;

export interface CursorAdapterDeps {
  hasBinary(name: string): boolean | Promise<boolean>;
  hasPath(pathValue: string): boolean | Promise<boolean>;
  readFile(pathValue: string): Promise<string | null>;
  readDir(pathValue: string): Promise<Array<{ name: string; isDirectory: boolean }>>;
}

const DEFAULT_DEPS: CursorAdapterDeps = {
  hasBinary: detectBinary,
  hasPath: detectPath,
  readFile: async (pathValue) => {
    try {
      return await readFile(pathValue, "utf8");
    } catch (error) {
      if (isMissingPathError(error)) {
        return null;
      }

      throw error;
    }
  },
  readDir: async (pathValue) => {
    try {
      const entries = await readdir(pathValue, { withFileTypes: true });
      return entries.map((entry) => ({
        name: entry.name,
        isDirectory: entry.isDirectory(),
      }));
    } catch (error) {
      if (isMissingPathError(error)) {
        return [];
      }

      throw error;
    }
  },
};

function isMissingPathError(error: unknown): error is NodeJS.ErrnoException {
  if (!isErrnoException(error)) {
    return false;
  }

  return error.code === "ENOENT" || error.code === "ENOTDIR";
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error;
}

const SUPPORTED_CAPABILITIES: Platform["supportedCapabilities"] = [
  "skills",
  "mcps",
  "plugins",
  "config",
  "apply",
];

interface CursorPlatformDefinition {
  id: string;
  name: string;
  binaryName: string;
  configLocations: readonly string[];
  supportedCapabilities: Platform["supportedCapabilities"];
  notImplementedMessage: string;
}

interface ProjectMcpPluginResource {
  serverIdentifier: string;
  name: string;
  description?: string;
  location: string;
}

const DEFAULT_CURSOR_DEFINITION: CursorPlatformDefinition = {
  id: "cursor",
  name: "Cursor",
  binaryName: "cursor",
  configLocations: DEFAULT_PATHS,
  supportedCapabilities: SUPPORTED_CAPABILITIES,
  notImplementedMessage: "CursorAdapter apply flow is not implemented yet.",
};

const CURSOR_PREVIEW_WARNING =
  "Preview only: apply writes a constrained preview file and does not touch Cursor production config.";

const PROJECT_MCP_PLUGIN_SCAN_DEPTH = 2;
const RESOURCE_SCAN_CACHE_TTL_MS = 2_000;

interface TimedCacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
}

export class CursorAdapter implements PlatformAdapter {
  readonly id = this.definition.id;
  protected readonly deps: CursorAdapterDeps;
  private readonly itemCache = new Map<ExtensionKind, TimedCacheEntry<ExtensionItem[]>>();
  private readonly discoverableCountCache = new Map<"skill" | "mcp", TimedCacheEntry<number>>();
  private resourceStatsCache: TimedCacheEntry<PlatformResourceStats> | null = null;

  constructor(deps: Partial<CursorAdapterDeps> = {}) {
    this.deps = {
      ...DEFAULT_DEPS,
      ...deps,
    };
  }

  protected get definition(): CursorPlatformDefinition {
    return DEFAULT_CURSOR_DEFINITION;
  }

  protected get skillsDirectory(): string | null {
    return `${process.env.HOME ?? ""}/.cursor/skills`;
  }

  protected get configFile(): string | null {
    return `${process.env.HOME ?? ""}/Library/Application Support/Cursor/User/settings.json`;
  }

  protected get mcpFile(): string | null {
    return `${process.env.HOME ?? ""}/.cursor/mcp.json`;
  }

  protected get projectMcpPluginsDirectory(): string | null {
    return this.id === "cursor" ? `${process.env.HOME ?? ""}/.cursor/projects` : null;
  }

  protected get previewFile(): string {
    return `${process.env.HOME ?? ""}/.cursor-manager-preview.json`;
  }

  async detect(): Promise<Platform> {
    const checks = await Promise.all([
      Promise.resolve(this.deps.hasBinary(this.definition.binaryName)),
      ...this.definition.configLocations.map((pathValue) =>
        Promise.resolve(this.deps.hasPath(pathValue)),
      ),
    ]);

    const installEvidence: string[] = [];

    if (checks[0]) {
      installEvidence.push(`binary:${this.definition.binaryName}`);
    }

    this.definition.configLocations.forEach((pathValue, index) => {
      if (checks[index + 1]) {
        installEvidence.push(pathValue);
      }
    });

    return {
      id: this.id,
      name: this.definition.name,
      status: installEvidence.length > 0 ? "installed" : "not_installed",
      installEvidence,
      configLocations: [...this.definition.configLocations],
      supportedCapabilities: this.definition.supportedCapabilities,
    };
  }

  getOverview(): Promise<Platform> {
    return this.detect();
  }

  async listItems(kind: ExtensionKind): Promise<ExtensionItem[]> {
    const cached = this.getFreshCacheEntry(this.itemCache.get(kind));
    if (cached) {
      return cached.promise;
    }

    const promise =
      kind === "skill"
        ? this.listSkillItems()
        : kind === "plugin"
          ? this.listPluginItems()
          : this.listMcpItems();

    this.itemCache.set(kind, this.createCacheEntry(promise));

    try {
      return await promise;
    } catch (error) {
      if (this.itemCache.get(kind)?.promise === promise) {
        this.itemCache.delete(kind);
      }

      throw error;
    }
  }

  async getConfig(): Promise<ConfigEntry[]> {
    return this.getConfigEntries();
  }

  async getResourceStats(): Promise<PlatformResourceStats> {
    const cached = this.getFreshCacheEntry(this.resourceStatsCache);
    if (cached) {
      return cached.promise;
    }

    const promise = this.computeResourceStats();
    this.resourceStatsCache = this.createCacheEntry(promise);

    try {
      return await promise;
    } catch (error) {
      if (this.resourceStatsCache?.promise === promise) {
        this.resourceStatsCache = null;
      }

      throw error;
    }
  }

  private async computeResourceStats(): Promise<PlatformResourceStats> {
    const [enabledSkills, enabledMcps, enabledPlugins, discoverableSkillCount, discoverableMcpCount] =
      await Promise.all([
        this.listItems("skill"),
        this.listItems("mcp"),
        this.listItems("plugin"),
        this.getCachedDiscoverableCount("skill", () => this.getDiscoverableSkillCount()),
        this.getCachedDiscoverableCount("mcp", () => this.getDiscoverableMcpCount()),
      ]);

    return {
      skills: {
        enabled: enabledSkills.length,
        discoverable: Math.max(enabledSkills.length, discoverableSkillCount),
      },
      mcps: {
        enabled: enabledMcps.length,
        discoverable: Math.max(enabledMcps.length, discoverableMcpCount),
      },
      plugins: {
        enabled: enabledPlugins.length,
        discoverable: enabledPlugins.length,
      },
    };
  }

  protected clearRuntimeCaches() {
    this.itemCache.clear();
    this.discoverableCountCache.clear();
    this.resourceStatsCache = null;
  }

  private async getCachedDiscoverableCount(
    kind: "skill" | "mcp",
    load: () => Promise<number>,
  ): Promise<number> {
    const cached = this.getFreshCacheEntry(this.discoverableCountCache.get(kind));
    if (cached) {
      return cached.promise;
    }

    const promise = load();
    this.discoverableCountCache.set(kind, this.createCacheEntry(promise));

    try {
      return await promise;
    } catch (error) {
      if (this.discoverableCountCache.get(kind)?.promise === promise) {
        this.discoverableCountCache.delete(kind);
      }

      throw error;
    }
  }

  private createCacheEntry<T>(promise: Promise<T>): TimedCacheEntry<T> {
    return {
      promise,
      expiresAt: Date.now() + RESOURCE_SCAN_CACHE_TTL_MS,
    };
  }

  private getFreshCacheEntry<T>(
    entry: TimedCacheEntry<T> | null | undefined,
  ): TimedCacheEntry<T> | null {
    if (!entry || entry.expiresAt <= Date.now()) {
      return null;
    }

    return entry;
  }

  async buildApplyPlan(input: BuildApplyPlanInput): Promise<ApplyPlan> {
    if (!this.supportsConstrainedPreviewApply()) {
      return {
        targetPlatform: this.id,
        operationType: input.kind === "skill" ? "install_skill" : "install_mcp",
        filesToCreate: [],
        filesToModify: [],
        envToAdd: [],
        conflicts: [],
        warnings: [this.definition.notImplementedMessage],
      };
    }

    return {
      targetPlatform: this.id,
      operationType: input.kind === "skill" ? "install_skill" : "install_mcp",
      filesToCreate: [this.previewFile],
      filesToModify: [],
      envToAdd: [],
      conflicts: [],
      warnings: [
        CURSOR_PREVIEW_WARNING,
        `Preview target: ${input.kind} '${input.itemName}'.`,
      ],
    };
  }

  async apply(plan: ApplyPlan): Promise<ApplyResult> {
    if (!this.supportsConstrainedPreviewApply()) {
      return {
        success: false,
        summary: this.definition.notImplementedMessage,
        changedFiles: [],
      };
    }

    const previewPayload = {
      previewOnly: true,
      targetPlatform: this.id,
      writtenAt: new Date().toISOString(),
      plan,
    };

    await writeFile(`${this.previewFile}`, `${JSON.stringify(previewPayload, null, 2)}\n`, "utf8");
    this.clearRuntimeCaches();

    return {
      success: true,
      summary: `Wrote constrained Cursor preview to ${this.previewFile}.`,
      changedFiles: [this.previewFile],
    };
  }

  async buildMigrationPlan(input: BuildMigrationPlanInput): Promise<MigrationPlan> {
    const operationType = input.item.kind === "skill" ? "migrate_skill" : "migrate_mcp";
    const plan: MigrationPlan = {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: this.id,
      kind: input.item.kind,
      itemId: input.item.id,
      itemName: input.item.name,
      operationType,
      filesToCreate: [],
      filesToModify: [],
      conflicts: [],
      warnings: [],
    };

    if (input.sourcePlatform === this.id) {
      plan.conflicts.push("Source and target platform are the same.");
      return plan;
    }

    if (input.item.kind === "skill") {
      return this.buildSkillMigrationPlan(input, plan);
    }

    return this.buildMcpMigrationPlan(input, plan);
  }

  async migrate(input: BuildMigrationPlanInput): Promise<MigrationResult> {
    const plan = await this.buildMigrationPlan(input);

    if (plan.conflicts.length > 0) {
      return {
        success: false,
        summary: `Migration blocked: ${plan.conflicts.join("; ")}`,
        changedFiles: [],
      };
    }

    if (input.item.kind === "skill") {
      const sourceDirectory = dirname(input.item.location);
      const targetDirectory = this.resolveTargetSkillDirectory(input.item);
      if (!targetDirectory) {
        return {
          success: false,
          summary: "Target platform does not support skill migration.",
          changedFiles: [],
        };
      }

      await mkdir(dirname(targetDirectory), { recursive: true });
      await cp(sourceDirectory, targetDirectory, {
        recursive: true,
        errorOnExist: true,
        force: false,
      });
      this.clearRuntimeCaches();

      return {
        success: true,
        summary: `Migrated skill '${input.item.name}' to ${this.id}.`,
        changedFiles: [targetDirectory],
      };
    }

    const serverConfig = await this.extractSourceMcpServerConfig(input.item);
    if (!serverConfig) {
      return {
        success: false,
        summary: `Unable to read MCP server '${input.item.name}' from source config.`,
        changedFiles: [],
      };
    }

    const changedFile = await this.writeMigratedMcpServer(input.item.name, serverConfig);
    this.clearRuntimeCaches();

    return {
      success: true,
      summary: `Migrated MCP '${input.item.name}' to ${this.id}.`,
      changedFiles: [changedFile],
    };
  }

  protected async buildSkillMigrationPlan(
    input: BuildMigrationPlanInput,
    plan: MigrationPlan,
  ): Promise<MigrationPlan> {
    const targetDirectory = this.resolveTargetSkillDirectory(input.item);

    if (!targetDirectory) {
      plan.conflicts.push("Target platform does not support skill migration.");
      return plan;
    }

    const sourceDirectory = dirname(input.item.location);

    if (normalizePath(sourceDirectory) === normalizePath(targetDirectory)) {
      plan.conflicts.push("Source skill directory already matches the target directory.");
      return plan;
    }

    if (await Promise.resolve(this.deps.hasPath(targetDirectory))) {
      plan.conflicts.push(`Target skill already exists: ${targetDirectory}`);
      plan.filesToModify.push(targetDirectory);
      return plan;
    }

    plan.filesToCreate.push(targetDirectory);

    if ((input.item.configRequirements?.length ?? 0) > 0) {
      plan.warnings.push("Skill files will be migrated; required config values stay in their existing config sources.");
    }

    return plan;
  }

  protected async buildMcpMigrationPlan(
    input: BuildMigrationPlanInput,
    plan: MigrationPlan,
  ): Promise<MigrationPlan> {
    const targetFile = this.targetMcpConfigFile;

    if (!targetFile) {
      plan.conflicts.push("Target platform does not support MCP migration.");
      return plan;
    }

    const serverConfig = await this.extractSourceMcpServerConfig(input.item);
    if (!serverConfig) {
      plan.conflicts.push(`Unable to read MCP server '${input.item.name}' from source config.`);
      return plan;
    }

    const existingNames = await this.readTargetMcpServerNames();
    if (existingNames.has(input.item.name.toLowerCase())) {
      plan.conflicts.push(`Target MCP already exists: ${input.item.name}`);
      plan.filesToModify.push(targetFile);
      return plan;
    }

    if (await Promise.resolve(this.deps.hasPath(targetFile))) {
      plan.filesToModify.push(targetFile);
    } else {
      plan.filesToCreate.push(targetFile);
    }

    return plan;
  }

  protected resolveTargetSkillDirectory(item: ExtensionItem): string | null {
    if (!this.skillsDirectory) {
      return null;
    }

    return join(expandHome(this.skillsDirectory), sanitizePathSegment(item.name));
  }

  protected get targetMcpConfigFile(): string | null {
    return this.mcpFile ? expandHome(this.mcpFile) : null;
  }

  protected async readTargetMcpServerNames(): Promise<Set<string>> {
    const targetFile = this.targetMcpConfigFile;
    const names = new Set<string>();

    if (!targetFile) {
      return names;
    }

    const content = await this.deps.readFile(targetFile);
    if (!content) {
      return names;
    }

    const parsed = parseJsonc(content);
    const mcpServers = getRecord(isRecord(parsed) ? parsed.mcpServers : null);

    for (const name of Object.keys(mcpServers)) {
      names.add(name.toLowerCase());
    }

    return names;
  }

  protected async writeMigratedMcpServer(
    name: string,
    serverConfig: Record<string, unknown>,
  ): Promise<string> {
    const targetFile = this.targetMcpConfigFile;
    if (!targetFile) {
      throw new Error("Target platform does not support MCP migration.");
    }

    const content = await this.deps.readFile(targetFile);
    const parsed = content ? parseJsonc(content) : null;
    const config = isRecord(parsed) ? { ...parsed } : {};
    const existingMcpServers = getRecord(config.mcpServers);

    config.mcpServers = {
      ...existingMcpServers,
      [name]: serverConfig,
    };

    await mkdir(dirname(targetFile), { recursive: true });
    await writeFile(targetFile, `${JSON.stringify(config, null, 2)}\n`, "utf8");

    return targetFile;
  }

  protected async extractSourceMcpServerConfig(
    item: ExtensionItem,
  ): Promise<Record<string, unknown> | null> {
    const content = await this.deps.readFile(item.location);
    if (!content) {
      return null;
    }

    const parsed = item.rawConfigRef?.startsWith("mcp_servers.")
      ? parseTomlLite(content)
      : parseJsonc(content);

    if (!isRecord(parsed)) {
      return null;
    }

    const servers = item.rawConfigRef?.startsWith("mcp_servers.")
      ? getRecord(parsed.mcp_servers)
      : getRecord(parsed.mcpServers);
    const exactConfig = servers[item.name];

    if (isRecord(exactConfig)) {
      return exactConfig;
    }

    const normalizedName = item.name.toLowerCase();
    const matchedName = Object.keys(servers).find((name) => name.toLowerCase() === normalizedName);
    const matchedConfig = matchedName ? servers[matchedName] : null;

    return isRecord(matchedConfig) ? matchedConfig : null;
  }

  protected supportsConstrainedPreviewApply(): boolean {
    return this.id === "cursor";
  }

  protected get discoverableSkillRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.cursor`,
      ...this.sharedSkillsDirectories,
    ];
  }

  protected get discoverableMcpRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.cursor`,
      `${process.env.HOME ?? ""}/Library/Application Support/Cursor`,
    ];
  }

  protected get sharedSkillsDirectories(): string[] {
    return [`${process.env.HOME ?? ""}/.agents/skills`];
  }

  protected get environmentConfigFiles(): string[] {
    const home = process.env.HOME ?? "";

    return [
      `${home}/.zshrc`,
      `${home}/.zprofile`,
      `${home}/.zshenv`,
      `${home}/.bashrc`,
      `${home}/.bash_profile`,
      `${home}/.profile`,
      `${home}/.config/fish/config.fish`,
      `${home}/.skynet-cli/.env`,
      `${home}/.cursor/.env`,
      `${home}/.codex/.env`,
      `${home}/.claude/.env`,
      `${home}/.workbuddy/.env`,
    ];
  }

  protected get credentialValueFiles(): Array<{ path: string; keys: string[] }> {
    const home = process.env.HOME ?? "";

    return [
      {
        path: `${home}/.config/ima/client_id`,
        keys: ["IMA_OPENAPI_CLIENTID"],
      },
      {
        path: `${home}/.config/ima/api_key`,
        keys: ["IMA_OPENAPI_APIKEY"],
      },
    ];
  }

  protected get keyStoreConfigFiles(): string[] {
    const home = process.env.HOME ?? "";

    return [
      `${home}/.skynet-cli/tokens.json`,
    ];
  }

  protected get keyStoreSearchDirectories(): string[] {
    const home = process.env.HOME ?? "";

    return [
      `${home}/.skynet-cli`,
      `${home}/.cursor`,
      `${home}/.codex`,
      `${home}/.claude`,
      `${home}/.workbuddy`,
    ];
  }

  protected get skillDirectories(): Array<{ path: string; idPrefix: string }> {
    const directories: Array<{ path: string; idPrefix: string }> = [];

    if (this.skillsDirectory) {
      directories.push({
        path: expandHome(this.skillsDirectory),
        idPrefix: this.id,
      });
    }

    for (const pathValue of this.sharedSkillsDirectories) {
      directories.push({
        path: expandHome(pathValue),
        idPrefix: "shared",
      });
    }

    const unique = new Map<string, { path: string; idPrefix: string }>();

    for (const directory of directories) {
      const key = directory.path.toLowerCase();
      if (!unique.has(key)) {
        unique.set(key, directory);
      }
    }

    return [...unique.values()];
  }

  protected async listSkillItems(): Promise<ExtensionItem[]> {
    if (this.skillDirectories.length === 0) {
      return [];
    }

    const byLocation = new Set<string>();
    const collected: Array<{ item: ExtensionItem; idPrefix: string }> = [];

    for (const directory of this.skillDirectories) {
      const items = await scanSkillItems(directory.path, this.deps);

      for (const item of items) {
        const locationKey = item.location.toLowerCase();
        if (byLocation.has(locationKey)) {
          continue;
        }

        byLocation.add(locationKey);
        collected.push({ item, idPrefix: directory.idPrefix });
      }
    }

    const mergedCandidates = this.filterSharedDuplicateSkills(collected);
    const usedIds = new Set<string>();
    const merged = mergedCandidates.map((entry) => ({
      ...entry.item,
      id: this.buildUniqueSkillId(entry.item.id, entry.item.name, entry.idPrefix, usedIds),
    }));

    return merged.sort(
      (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
    );
  }

  protected async listMcpItems(): Promise<ExtensionItem[]> {
    const [jsonConfig, mcpConfig, projectPluginMcps] = await Promise.all([
      this.readJsonConfig(),
      this.readMcpConfig(),
      this.listProjectMcpPluginItems(),
    ]);

    const itemMap = new Map<string, ExtensionItem>();
    const sources: Array<{ location: string; servers: Record<string, unknown> }> = [
      {
        location: expandHome(this.mcpFile ?? ""),
        servers: getRecord(mcpConfig?.mcpServers),
      },
      {
        location: expandHome(this.configFile ?? ""),
        servers: getRecord(jsonConfig?.mcpServers),
      },
    ];

    for (const source of sources) {
      for (const name of Object.keys(source.servers)) {
        const key = name.toLowerCase();
        if (itemMap.has(key)) {
          continue;
        }

        itemMap.set(key, {
          id: name,
          kind: "mcp",
          name,
          source: "config",
          location: source.location,
          enabled: true,
          rawConfigRef: `mcpServers.${name}`,
        });
      }
    }

    for (const item of projectPluginMcps) {
      const key = item.name.toLowerCase();
      if (itemMap.has(key)) {
        continue;
      }

      itemMap.set(key, item);
    }

    return [...itemMap.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  private async listProjectMcpPluginItems(): Promise<ExtensionItem[]> {
    return (await this.listProjectMcpPluginResources()).map((plugin) => ({
      id: `plugin/${plugin.serverIdentifier}`,
      kind: "mcp",
      name: plugin.name,
      description: plugin.description,
      source: "plugin",
      location: plugin.location,
      enabled: true,
      rawConfigRef: `projectMcpPlugins.${plugin.serverIdentifier}`,
    }));
  }

  protected async listPluginItems(): Promise<ExtensionItem[]> {
    return (await this.listProjectMcpPluginResources()).map((plugin) => ({
      id: `plugin/${plugin.serverIdentifier}`,
      kind: "plugin",
      name: plugin.name,
      description: plugin.description,
      source: "plugin",
      location: plugin.location,
      enabled: true,
      rawConfigRef: `projectMcpPlugins.${plugin.serverIdentifier}`,
    }));
  }

  private async listProjectMcpPluginResources(): Promise<ProjectMcpPluginResource[]> {
    const rootDirectory = this.projectMcpPluginsDirectory;
    if (!rootDirectory) {
      return [];
    }

    const mcpDirectories = await findDirectoriesByName({
      rootDirectory: expandHome(rootDirectory),
      targetDirectoryName: "mcps",
      maxDepth: PROJECT_MCP_PLUGIN_SCAN_DEPTH,
      readDir: this.deps.readDir,
      stopTraversalWhenMatched: true,
    });
    const byIdentifier = new Map<string, ProjectMcpPluginResource>();

    for (const mcpDirectory of mcpDirectories) {
      const entries = await this.deps.readDir(mcpDirectory);

      for (const entry of entries) {
        if (!entry.isDirectory || !entry.name.startsWith("plugin-")) {
          continue;
        }

        const pluginDirectory = join(mcpDirectory, entry.name);
        const metadataPath = join(pluginDirectory, "SERVER_METADATA.json");
        const metadata = await this.readProjectMcpPluginMetadata(metadataPath);
        const serverIdentifier = metadata.serverIdentifier ?? basename(pluginDirectory);
        const serverName = normalizeProjectMcpPluginDisplayName(
          serverIdentifier,
          metadata.serverName,
        );
        const toolNames = await this.readProjectMcpPluginToolNames(pluginDirectory);
        const description =
          metadata.description ?? buildProjectMcpPluginDescription(serverName, toolNames);
        const identifierKey = serverIdentifier.toLowerCase();

        if (byIdentifier.has(identifierKey)) {
          continue;
        }

        byIdentifier.set(identifierKey, {
          serverIdentifier,
          name: serverName,
          description,
          location: metadataPath,
        });
      }
    }

    return [...byIdentifier.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  private async readProjectMcpPluginToolNames(pluginDirectory: string): Promise<string[]> {
    const toolsDirectory = join(pluginDirectory, "tools");
    const entries = await this.deps.readDir(toolsDirectory);

    return entries
      .filter((entry) => !entry.isDirectory && entry.name.endsWith(".json"))
      .map((entry) => entry.name.replace(/\.json$/u, ""))
      .sort((left, right) => left.localeCompare(right));
  }

  private async readProjectMcpPluginMetadata(
    metadataPath: string,
  ): Promise<{ serverIdentifier?: string; serverName?: string; description?: string }> {
    const content = await this.deps.readFile(metadataPath);
    if (!content) {
      return {};
    }

    const parsed = parseJsonc(content);
    if (!isRecord(parsed)) {
      return {};
    }

    return {
      serverIdentifier: getStringValue(parsed.serverIdentifier),
      serverName: getStringValue(parsed.serverName),
      description: getStringValue(parsed.description),
    };
  }

  protected async getConfigEntries(): Promise<ConfigEntry[]> {
    const entries: ConfigEntry[] = [];
    const [config, mcpConfig, skills] = await Promise.all([
      this.readJsonConfig(),
      this.readMcpConfig(),
      this.listItems("skill"),
    ]);

    if (config) {
      entries.push(
        ...flattenConfigEntries(config, {
          originFile: expandHome(this.configFile ?? ""),
          valueSource: "config",
        }),
      );
    }

    if (mcpConfig) {
      entries.push(
        ...flattenConfigEntries(mcpConfig, {
          originFile: expandHome(this.mcpFile ?? ""),
          valueSource: "config",
        }),
      );
    }

    const requiredKeys = collectSkillConfigKeys(skills);
    const environmentSources = await this.collectEnvironmentConfigSources(requiredKeys);
    entries.push(
      ...buildEnvironmentConfigEntries(requiredKeys, environmentSources),
    );

    return entries;
  }

  protected async collectEnvironmentConfigSources(
    requiredKeys: string[] = [],
  ): Promise<EnvironmentLookupSource[]> {
    const sources: EnvironmentLookupSource[] = [
      {
        originFile: "process.env",
        valueSource: "environment",
        variables: process.env,
      },
    ];

    const loadedFiles = new Set<string>();
    const requiredLookupSet = new Set(
      requiredKeys
        .map((key) => normalizeLookupKeyForDiscovery(key))
        .filter((key): key is string => key.length > 0),
    );

    for (const filePath of this.environmentConfigFiles) {
      const expandedPath = expandHome(filePath);
      const normalizedKey = expandedPath.toLowerCase();

      if (loadedFiles.has(normalizedKey)) {
        continue;
      }

      loadedFiles.add(normalizedKey);

      const content = await this.deps.readFile(expandedPath);
      if (!content) {
        continue;
      }

      const variables = parseEnvLikeVariables(content);
      if (Object.keys(variables).length === 0) {
        continue;
      }

      sources.push({
        originFile: expandedPath,
        valueSource: "environment",
        variables,
      });
    }

    for (const file of this.credentialValueFiles) {
      const expandedPath = expandHome(file.path);
      const normalizedKey = expandedPath.toLowerCase();

      if (loadedFiles.has(normalizedKey)) {
        continue;
      }

      loadedFiles.add(normalizedKey);

      const content = await this.deps.readFile(expandedPath);
      if (!content) {
        continue;
      }

      const value = normalizeCredentialValue(content);
      if (!value) {
        continue;
      }

      const variables = Object.fromEntries(
        file.keys
          .map((key) => key.trim())
          .filter((key) => key.length > 0)
          .map((key) => [key, value]),
      );

      if (Object.keys(variables).length === 0) {
        continue;
      }

      sources.push({
        originFile: expandedPath,
        valueSource: "environment",
        variables,
      });
    }

    const discoveredKeyStoreFiles =
      requiredLookupSet.size === 0
        ? []
        : await this.discoverMatchingKeyStoreFiles(requiredLookupSet);
    const keyStoreFiles = [...new Set([...this.keyStoreConfigFiles, ...discoveredKeyStoreFiles])];

    for (const filePath of keyStoreFiles) {
      const expandedPath = expandHome(filePath);
      const normalizedKey = expandedPath.toLowerCase();

      if (loadedFiles.has(normalizedKey)) {
        continue;
      }

      loadedFiles.add(normalizedKey);

      const content = await this.deps.readFile(expandedPath);
      if (!content) {
        continue;
      }

      const parsed = parseJsonc(content);
      const variables = filterVariablesByRequiredKeys(
        extractStructuredConfigVariables(parsed),
        requiredLookupSet,
      );
      if (Object.keys(variables).length === 0) {
        continue;
      }

      sources.push({
        originFile: expandedPath,
        valueSource: "environment",
        variables,
      });
    }

    return sources;
  }

  protected async discoverMatchingKeyStoreFiles(
    requiredLookupSet: ReadonlySet<string>,
  ): Promise<string[]> {
    const discovered = new Set<string>();
    const roots = this.keyStoreSearchDirectories.map((root) => expandHome(root));

    for (const root of roots) {
      const files = await this.scanJsonLikeFiles(root, 4);

      for (const filePath of files) {
        const content = await this.deps.readFile(filePath);
        if (!content) {
          continue;
        }

        const parsed = parseJsonc(content);
        const variables = filterVariablesByRequiredKeys(
          extractStructuredConfigVariables(parsed),
          requiredLookupSet,
        );

        if (Object.keys(variables).length === 0) {
          continue;
        }

        discovered.add(filePath);
      }
    }

    return [...discovered];
  }

  protected async readJsonConfig(): Promise<Record<string, unknown> | null> {
    if (!this.configFile) {
      return null;
    }

    const originFile = expandHome(this.configFile);
    const content = await this.deps.readFile(originFile);

    if (!content) {
      return null;
    }

    const parsed = parseJsonc(content);
    return isRecord(parsed) ? parsed : null;
  }

  protected async readMcpConfig(): Promise<Record<string, unknown> | null> {
    if (!this.mcpFile) {
      return null;
    }

    const originFile = expandHome(this.mcpFile);
    const content = await this.deps.readFile(originFile);

    if (!content) {
      return null;
    }

    const parsed = parseJsonc(content);
    return isRecord(parsed) ? parsed : null;
  }

  protected async getDiscoverableSkillCount(): Promise<number> {
    const paths = new Set<string>();

    for (const root of this.discoverableSkillRoots) {
      const files = await this.scanFilesByName(expandHome(root), "SKILL.md");
      for (const filePath of files) {
        paths.add(filePath);
      }
    }

    return paths.size;
  }

  protected buildSkillDedupSignature(item: ExtensionItem): string {
    const requirementSignature = [...(item.configRequirements ?? [])]
      .map((requirement) => `${requirement.key.toUpperCase()}:${requirement.category}`)
      .sort()
      .join("|");
    const hintSignature = [...(item.configHints ?? [])]
      .map((hint) => hint.toUpperCase())
      .sort()
      .join("|");
    const description = (item.description ?? "").replace(/\s+/gu, " ").trim().toLowerCase();
    const normalizedName = item.name.trim().toLowerCase();

    return [normalizedName, description, hintSignature, requirementSignature].join("::");
  }

  protected filterSharedDuplicateSkills(
    entries: Array<{ item: ExtensionItem; idPrefix: string }>,
  ): Array<{ item: ExtensionItem; idPrefix: string }> {
    const signatureCache = new Map<string, string>();
    const getSignature = (entry: { item: ExtensionItem; idPrefix: string }) => {
      const key = `${entry.idPrefix}:${entry.item.location}`;
      const cached = signatureCache.get(key);
      if (cached) {
        return cached;
      }

      const signature = this.buildSkillDedupSignature(entry.item);
      signatureCache.set(key, signature);
      return signature;
    };

    const primarySignatures = new Set(
      entries
        .filter((entry) => entry.idPrefix !== "shared")
        .map((entry) => getSignature(entry)),
    );

    return entries.filter((entry) => {
      if (entry.idPrefix !== "shared") {
        return true;
      }

      return !primarySignatures.has(getSignature(entry));
    });
  }

  private buildUniqueSkillId(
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

  protected async getDiscoverableMcpCount(): Promise<number> {
    const names = new Set<string>();
    const enabledMcps = await this.listItems("mcp");

    for (const item of enabledMcps) {
      names.add(item.name.toLowerCase());
    }

    for (const root of this.discoverableMcpRoots) {
      const files = await this.scanFilesByName(root, "mcp.json");

      for (const filePath of files) {
        const content = await this.deps.readFile(filePath);
        if (!content) {
          continue;
        }

        const parsed = parseJsonc(content);
        const mcpServers = getRecord(isRecord(parsed) ? parsed.mcpServers : null);

        for (const name of Object.keys(mcpServers)) {
          names.add(name.toLowerCase());
        }
      }
    }

    return names.size;
  }

  protected async scanFilesByName(rootDirectory: string, targetFileName: string): Promise<string[]> {
    return findFilesByName({
      rootDirectory,
      targetFileName,
      maxDepth: 10,
      readDir: this.deps.readDir,
    });
  }

  protected async scanJsonLikeFiles(rootDirectory: string, maxDepth = 4): Promise<string[]> {
    return findFilesByPattern({
      rootDirectory,
      maxDepth,
      fileNamePattern: JSON_LIKE_FILE_PATTERN,
      skipDirectoryNames: KEYSTORE_SCAN_SKIP_DIRECTORIES,
      readDir: this.deps.readDir,
    });
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function getStringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function normalizeProjectMcpPluginName(serverIdentifier: string): string {
  const [, providerName, ...nameParts] = serverIdentifier.split("-");
  const fallbackName = nameParts.join("-") || providerName || serverIdentifier;

  return fallbackName.trim() || serverIdentifier;
}

function normalizeProjectMcpPluginDisplayName(
  serverIdentifier: string,
  serverName: string | undefined,
): string {
  if (serverName && serverName !== serverIdentifier && !serverName.startsWith("plugin-")) {
    return serverName;
  }

  return normalizeProjectMcpPluginName(serverIdentifier);
}

function buildProjectMcpPluginDescription(pluginName: string, toolNames: string[]): string {
  if (toolNames.length === 0) {
    return `Cursor 项目 MCP 插件：${pluginName}。`;
  }

  const previewNames = toolNames.slice(0, 4).join("、");
  const suffix = toolNames.length > 4 ? ` 等 ${toolNames.length} 个工具` : `${toolNames.length} 个工具`;

  return `Cursor 项目 MCP 插件，提供 ${suffix}：${previewNames}。`;
}

function normalizeCredentialValue(content: string): string | null {
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    if (
      (line.startsWith("\"") && line.endsWith("\"")) ||
      (line.startsWith("'") && line.endsWith("'"))
    ) {
      return line.slice(1, -1);
    }

    return line;
  }

  return null;
}

function extractStructuredConfigVariables(parsed: unknown): Record<string, string> {
  const variables: Record<string, string> = {};
  collectStructuredVariables(parsed, [], variables, 0, 6);
  return variables;
}

function collectStructuredVariables(
  value: unknown,
  pathSegments: string[],
  target: Record<string, string>,
  depth: number,
  maxDepth: number,
) {
  if (depth > maxDepth || value === null || value === undefined) {
    return;
  }

  if (typeof value === "string") {
    if (pathSegments.length === 0 || value.trim().length === 0) {
      return;
    }

    const key = normalizeLookupKeyForDiscovery(pathSegments.join("_"));
    if (key) {
      target[key] = value;
    }
    return;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    if (pathSegments.length === 0) {
      return;
    }

    const key = normalizeLookupKeyForDiscovery(pathSegments.join("_"));
    if (key) {
      target[key] = String(value);
    }
    return;
  }

  if (Array.isArray(value)) {
    return;
  }

  if (!isRecord(value)) {
    return;
  }

  for (const [key, childValue] of Object.entries(value)) {
    const normalizedSegment = normalizeLookupKeyForDiscovery(key);
    if (!normalizedSegment) {
      continue;
    }

    collectStructuredVariables(
      childValue,
      [...pathSegments, normalizedSegment],
      target,
      depth + 1,
      maxDepth,
    );
  }
}

function normalizeLookupKeyForDiscovery(value: string): string {
  return value
    .trim()
    .replace(/[^A-Za-z0-9]+/gu, "_")
    .replace(/^_+/u, "")
    .replace(/_+$/u, "")
    .toUpperCase();
}

function normalizePath(pathValue: string): string {
  return pathValue.replace(/\\/gu, "/").replace(/\/+$/u, "").toLowerCase();
}

function sanitizePathSegment(value: string): string {
  const sanitized = value
    .trim()
    .replace(/[/:\\]+/gu, "-")
    .replace(/^\.+$/u, "")
    .replace(/^\.+/u, "")
    .replace(/\.+$/u, "");

  return sanitized || "migrated-skill";
}

function filterVariablesByRequiredKeys(
  variables: Record<string, string>,
  requiredLookupSet: ReadonlySet<string>,
): Record<string, string> {
  if (requiredLookupSet.size === 0) {
    return variables;
  }

  const filtered: Record<string, string> = {};

  for (const [key, value] of Object.entries(variables)) {
    const normalized = normalizeLookupKeyForDiscovery(key);
    if (!normalized || !requiredLookupSet.has(normalized)) {
      continue;
    }

    filtered[key] = value;
  }

  return filtered;
}

const KEYSTORE_SCAN_SKIP_DIRECTORIES = new Set([
  "node_modules",
  ".git",
  "logs",
  "cache",
  "data",
  "tmp",
  "dist",
  "coverage",
]);

const JSON_LIKE_FILE_PATTERN = /\.(json|jsonc)$/iu;
