import type { ExtensionItem, Platform } from "@ai-platform-manager/core";

import { CursorAdapter } from "./cursor-adapter.js";
import {
  buildEnvironmentConfigEntries,
  collectSkillConfigKeys,
} from "./shared/environment-config-entries.js";
import { expandHome } from "./shared/expand-home.js";

export const DEFAULT_GLOBAL_SKILLS_PATHS = [`${process.env.HOME ?? ""}/.agents/skills`] as const;

const SUPPORTED_CAPABILITIES: Platform["supportedCapabilities"] = ["skills", "config"];

const DEFAULT_GLOBAL_SKILLS_DEFINITION = {
  id: "global-skills",
  name: "Global Skills",
  binaryName: "global-skills",
  configLocations: DEFAULT_GLOBAL_SKILLS_PATHS,
  supportedCapabilities: SUPPORTED_CAPABILITIES,
  notImplementedMessage: "GlobalSkillsAdapter apply flow is not implemented yet.",
};

export class GlobalSkillsAdapter extends CursorAdapter {
  protected override get definition() {
    return DEFAULT_GLOBAL_SKILLS_DEFINITION;
  }

  protected override get skillsDirectory(): string | null {
    return `${process.env.HOME ?? ""}/.agents/skills`;
  }

  protected override get configFile(): string | null {
    return null;
  }

  protected override get mcpFile(): string | null {
    return null;
  }

  protected override get sharedSkillsDirectories(): string[] {
    return [];
  }

  protected override get discoverableSkillRoots(): string[] {
    return [expandHome(`${process.env.HOME ?? ""}/.agents`)];
  }

  protected override get discoverableMcpRoots(): string[] {
    return [];
  }

  protected override async listMcpItems(): Promise<ExtensionItem[]> {
    return [];
  }

  protected override async getConfigEntries() {
    const skills = await this.listItems("skill");
    return buildEnvironmentConfigEntries(
      collectSkillConfigKeys(skills),
      await this.collectEnvironmentConfigSources(),
    );
  }

  protected override async getDiscoverableMcpCount(): Promise<number> {
    return 0;
  }
}
