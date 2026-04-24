import { join } from "node:path";

import type { ExtensionItem, Platform } from "@ai-platform-manager/core";

import { CursorAdapter } from "./cursor-adapter.js";
import { expandHome } from "./shared/expand-home.js";
import { parseJsonc } from "./shared/parse-jsonc.js";
import { scanSkillItems } from "./shared/scan-skill-items.js";

export const DEFAULT_WORKBUDDY_PATHS = [
  "/Applications/WorkBuddy.app",
  `${process.env.HOME ?? ""}/Library/Application Support/WorkBuddy`,
] as const;

const SUPPORTED_CAPABILITIES: Platform["supportedCapabilities"] = [
  "skills",
  "mcps",
  "plugins",
  "config",
  "apply",
];

const DEFAULT_WORKBUDDY_DEFINITION = {
  id: "workbuddy",
  name: "WorkBuddy",
  binaryName: "workbuddy",
  configLocations: DEFAULT_WORKBUDDY_PATHS,
  supportedCapabilities: SUPPORTED_CAPABILITIES,
  notImplementedMessage: "WorkBuddyAdapter apply flow is not implemented yet.",
};

interface WorkBuddyPluginRef {
  pluginName: string;
  marketplaceName: string;
}

export class WorkBuddyAdapter extends CursorAdapter {
  protected override get definition() {
    return DEFAULT_WORKBUDDY_DEFINITION;
  }

  protected override get skillsDirectory(): string | null {
    return `${process.env.HOME ?? ""}/.workbuddy/skills`;
  }

  protected override get configFile(): string | null {
    return `${process.env.HOME ?? ""}/.workbuddy/settings.json`;
  }

  protected override get mcpFile(): string | null {
    return `${process.env.HOME ?? ""}/.workbuddy/mcp.json`;
  }

  protected override get discoverableSkillRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.workbuddy`,
      ...this.sharedSkillsDirectories,
    ];
  }

  protected override get discoverableMcpRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.workbuddy`,
      `${process.env.HOME ?? ""}/Library/Application Support/WorkBuddy`,
    ];
  }

  protected override async listSkillItems(): Promise<ExtensionItem[]> {
    const [platformSkills, pluginSkills, mcps] = await Promise.all([
      super.listSkillItems(),
      this.listEnabledPluginSkillItems(),
      this.listItems("mcp"),
    ]);
    const skills = mergeSkillsByLocation([...platformSkills, ...pluginSkills]);
    const availableMcpNames = new Set(mcps.map((mcp) => mcp.name.toLowerCase()));

    return skills.map((skill) => {
      const ownerMcp = resolveWorkBuddyOwnerMcp(skill, availableMcpNames);

      return ownerMcp ? { ...skill, ownerMcp } : skill;
    });
  }

  protected get pluginMarketplacesDirectory(): string {
    return `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces`;
  }

  private async listEnabledPluginSkillItems(): Promise<ExtensionItem[]> {
    const pluginRefs = await this.readEnabledPluginRefs();
    const pluginSkills: ExtensionItem[] = [];

    for (const pluginRef of pluginRefs) {
      const skillRoots = this.getPluginSkillRoots(pluginRef);

      for (const skillRoot of skillRoots) {
        const items = await scanSkillItems(skillRoot, this.deps);

        pluginSkills.push(
          ...items.map((item) => ({
            ...item,
            id: buildPluginSkillId(pluginRef, item.id),
            source: "plugin",
          })),
        );
      }
    }

    return pluginSkills.sort(
      (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
    );
  }

  protected override async listPluginItems(): Promise<ExtensionItem[]> {
    const pluginRefs = await this.readEnabledPluginRefs();
    const plugins: ExtensionItem[] = [];

    for (const pluginRef of pluginRefs) {
      const roots = this.getPluginRoots(pluginRef);
      const root = await this.resolveExistingPluginRoot(roots);
      const manifestFile = join(root, ".codebuddy-plugin", "plugin.json");
      const metadata = await this.readPluginMetadata(manifestFile);
      const pluginName = metadata.name ?? pluginRef.pluginName;

      plugins.push({
        id: buildPluginResourceId(pluginRef),
        kind: "plugin",
        name: pluginName,
        description: metadata.description,
        source: "settings",
        location: metadata.found ? manifestFile : root,
        enabled: true,
        rawConfigRef: `enabledPlugins.${pluginRef.pluginName}@${pluginRef.marketplaceName}`,
      });
    }

    return plugins.sort((left, right) => left.name.localeCompare(right.name));
  }

  private async readEnabledPluginRefs(): Promise<WorkBuddyPluginRef[]> {
    const settingsFile = this.configFile;
    if (!settingsFile) {
      return [];
    }

    const content = await this.deps.readFile(expandHome(settingsFile));
    if (!content) {
      return [];
    }

    const parsed = parseJsonc(content);
    const enabledPlugins = isRecord(parsed) ? parsed.enabledPlugins : null;
    if (!isRecord(enabledPlugins)) {
      return [];
    }

    return Object.entries(enabledPlugins)
      .filter(([, enabled]) => enabled === true)
      .map(([key]) => parsePluginRef(key))
      .filter((pluginRef): pluginRef is WorkBuddyPluginRef => pluginRef !== null)
      .sort((left, right) =>
        `${left.marketplaceName}/${left.pluginName}`.localeCompare(
          `${right.marketplaceName}/${right.pluginName}`,
        ),
      );
  }

  private getPluginSkillRoots(pluginRef: WorkBuddyPluginRef): string[] {
    return this.getPluginRoots(pluginRef).map((root) => join(root, "skills"));
  }

  private getPluginRoots(pluginRef: WorkBuddyPluginRef): string[] {
    const root = expandHome(this.pluginMarketplacesDirectory);

    return [
      join(root, pluginRef.marketplaceName, "plugins", pluginRef.pluginName),
      join(root, pluginRef.marketplaceName, "external_plugins", pluginRef.pluginName),
    ];
  }

  private async resolveExistingPluginRoot(roots: string[]): Promise<string> {
    for (const root of roots) {
      if (await Promise.resolve(this.deps.hasPath(root))) {
        return root;
      }
    }

    return roots[0] ?? expandHome(this.pluginMarketplacesDirectory);
  }

  private async readPluginMetadata(
    manifestFile: string,
  ): Promise<{ found: boolean; name?: string; description?: string }> {
    const content = await this.deps.readFile(manifestFile);
    if (!content) {
      return { found: false };
    }

    const parsed = parseJsonc(content);
    if (!isRecord(parsed)) {
      return { found: true };
    }

    return {
      found: true,
      name: getStringValue(parsed.name),
      description: getStringValue(parsed.description) ?? getStringValue(parsed.description_en),
    };
  }
}

function parsePluginRef(value: string): WorkBuddyPluginRef | null {
  const [pluginName, marketplaceName] = value.split("@");
  if (!pluginName || !marketplaceName) {
    return null;
  }

  return { pluginName, marketplaceName };
}

function buildPluginSkillId(pluginRef: WorkBuddyPluginRef, skillId: string) {
  return [
    "plugin",
    pluginRef.marketplaceName,
    pluginRef.pluginName,
    skillId,
  ]
    .map((segment) => segment.replace(/\\/gu, "/").replace(/^\/+|\/+$/gu, ""))
    .filter((segment) => segment.length > 0)
    .join("/");
}

function buildPluginResourceId(pluginRef: WorkBuddyPluginRef) {
  return [
    "plugin",
    pluginRef.marketplaceName,
    pluginRef.pluginName,
  ]
    .map((segment) => segment.replace(/\\/gu, "/").replace(/^\/+|\/+$/gu, ""))
    .filter((segment) => segment.length > 0)
    .join("/");
}

function mergeSkillsByLocation(skills: ExtensionItem[]) {
  const seen = new Set<string>();
  const merged: ExtensionItem[] = [];

  for (const skill of skills) {
    const locationKey = skill.location.toLowerCase();
    if (seen.has(locationKey)) {
      continue;
    }

    seen.add(locationKey);
    merged.push(skill);
  }

  return merged.sort(
    (left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id),
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getStringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function resolveWorkBuddyOwnerMcp(
  skill: ExtensionItem,
  availableMcpNames: ReadonlySet<string>,
): string | undefined {
  if (skill.ownerMcp && availableMcpNames.has(skill.ownerMcp.toLowerCase())) {
    return skill.ownerMcp;
  }

  const text = [skill.id, skill.name, skill.description ?? "", skill.location]
    .join(" ")
    .toLowerCase();

  const candidates: Array<{ name: string; patterns: RegExp[] }> = [
    {
      name: "jira",
      patterns: [/\bjira\b/u],
    },
    {
      name: "confluence",
      patterns: [/\bconfluence\b/u],
    },
    {
      name: "tencent-docs",
      patterns: [/\btencent[-\s]?docs\b/u, /\bdocs\.qq\.com\b/u, /腾讯文档/u],
    },
    {
      name: "yapi",
      patterns: [/\byapi\b/u, /\brap\b/u],
    },
    {
      name: "gitlab",
      patterns: [/\bgitlab\b/u, /\bmerge request\b/u],
    },
  ];

  for (const candidate of candidates) {
    if (!availableMcpNames.has(candidate.name)) {
      continue;
    }

    if (candidate.patterns.some((pattern) => pattern.test(text))) {
      return candidate.name;
    }
  }

  return skill.ownerMcp;
}
