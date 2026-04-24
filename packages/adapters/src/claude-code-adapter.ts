import { join } from "node:path";

import type { ExtensionItem, Platform } from "@ai-platform-manager/core";

import { CursorAdapter } from "./cursor-adapter.js";

export const DEFAULT_CLAUDE_CODE_PATHS = [
  `${process.env.HOME ?? ""}/.claude`,
  `${process.env.HOME ?? ""}/.config/claude-code`,
] as const;

const SUPPORTED_CAPABILITIES: Platform["supportedCapabilities"] = [
  "skills",
  "mcps",
  "plugins",
  "config",
  "apply",
];

const DEFAULT_CLAUDE_CODE_DEFINITION = {
  id: "claude-code",
  name: "Claude Code",
  binaryName: "claude",
  configLocations: DEFAULT_CLAUDE_CODE_PATHS,
  supportedCapabilities: SUPPORTED_CAPABILITIES,
  notImplementedMessage: "ClaudeCodeAdapter apply flow is not implemented yet.",
};

export class ClaudeCodeAdapter extends CursorAdapter {
  protected override get definition() {
    return DEFAULT_CLAUDE_CODE_DEFINITION;
  }

  override async detect(): Promise<Platform> {
    const hasBinary = await Promise.resolve(this.deps.hasBinary(this.definition.binaryName));

    return {
      id: this.id,
      name: this.definition.name,
      status: hasBinary ? "installed" : "not_installed",
      installEvidence: hasBinary ? [`binary:${this.definition.binaryName}`] : [],
      configLocations: [...this.definition.configLocations],
      supportedCapabilities: this.definition.supportedCapabilities,
    };
  }

  protected override get skillsDirectory(): string | null {
    return `${process.env.HOME ?? ""}/.claude/skills`;
  }

  protected override get configFile(): string | null {
    return `${process.env.HOME ?? ""}/.claude/settings.json`;
  }

  protected override get mcpFile(): string | null {
    return `${process.env.HOME ?? ""}/.claude/mcp.json`;
  }

  protected get projectPluginsDirectory(): string {
    return `${process.env.HOME ?? ""}/.claude/projects`;
  }

  protected override async listPluginItems(): Promise<ExtensionItem[]> {
    const projectsRoot = this.projectPluginsDirectory;
    const projects = await this.deps.readDir(projectsRoot);
    const plugins = new Map<string, ExtensionItem>();

    for (const project of projects) {
      if (!project.isDirectory) {
        continue;
      }

      const projectDirectory = join(projectsRoot, project.name);
      const entries = await this.deps.readDir(projectDirectory);

      for (const entry of entries) {
        if (!entry.isDirectory || !entry.name.endsWith("-plugin")) {
          continue;
        }

        const pluginKey = entry.name.toLowerCase();
        if (plugins.has(pluginKey)) {
          continue;
        }

        const pluginName = entry.name.replace(/-plugin$/u, "");

        plugins.set(pluginKey, {
          id: `plugin/${entry.name}`,
          kind: "plugin",
          name: pluginName,
          description: "Claude project plugin cache.",
          source: "project-plugin",
          location: join(projectDirectory, entry.name),
          enabled: true,
          rawConfigRef: `projectPlugins.${entry.name}`,
        });
      }
    }

    return [...plugins.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  protected override get discoverableSkillRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.claude`,
      ...this.sharedSkillsDirectories,
    ];
  }

  protected override get discoverableMcpRoots(): string[] {
    return [
      `${process.env.HOME ?? ""}/.claude`,
      `${process.env.HOME ?? ""}/.config/claude-code`,
    ];
  }
}
