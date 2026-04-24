import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ClaudeCodeAdapter } from "./claude-code-adapter.js";
import { CodexAdapter } from "./codex-adapter.js";
import { CursorAdapter } from "./cursor-adapter.js";
import { GlobalSkillsAdapter } from "./global-skills-adapter.js";
import { WorkBuddyAdapter } from "./workbuddy-adapter.js";
import { detectPath } from "./shared/detect-path.js";
import { parseTomlLite } from "./shared/parse-toml-lite.js";

class FilesystemBackedCursorAdapter extends CursorAdapter {
  constructor(
    private readonly overrides: {
      configFile?: string | null;
      mcpFile?: string | null;
      previewFile?: string | null;
      skillsDirectory?: string | null;
      sharedSkillsDirectories?: string[];
      projectMcpPluginsDirectory?: string | null;
      environmentConfigFiles?: string[];
      credentialValueFiles?: Array<{ path: string; keys: string[] }>;
      keyStoreConfigFiles?: string[];
      keyStoreSearchDirectories?: string[];
    },
  ) {
    super();
  }

  protected override get configFile(): string | null {
    return "configFile" in this.overrides ? this.overrides.configFile ?? null : super.configFile;
  }

  protected override get skillsDirectory(): string | null {
    return "skillsDirectory" in this.overrides
      ? this.overrides.skillsDirectory ?? null
      : super.skillsDirectory;
  }

  protected override get mcpFile(): string | null {
    return "mcpFile" in this.overrides ? this.overrides.mcpFile ?? null : super.mcpFile;
  }

  protected override get sharedSkillsDirectories(): string[] {
    return "sharedSkillsDirectories" in this.overrides
      ? this.overrides.sharedSkillsDirectories ?? []
      : super.sharedSkillsDirectories;
  }

  protected get projectMcpPluginsDirectory(): string | null {
    return "projectMcpPluginsDirectory" in this.overrides
      ? this.overrides.projectMcpPluginsDirectory ?? null
      : null;
  }

  protected override get previewFile(): string {
    return "previewFile" in this.overrides
      ? this.overrides.previewFile ?? super.previewFile
      : super.previewFile;
  }

  protected override get environmentConfigFiles(): string[] {
    return "environmentConfigFiles" in this.overrides
      ? this.overrides.environmentConfigFiles ?? []
      : super.environmentConfigFiles;
  }

  protected override get credentialValueFiles(): Array<{ path: string; keys: string[] }> {
    return "credentialValueFiles" in this.overrides
      ? this.overrides.credentialValueFiles ?? []
      : super.credentialValueFiles;
  }

  protected override get keyStoreConfigFiles(): string[] {
    return "keyStoreConfigFiles" in this.overrides
      ? this.overrides.keyStoreConfigFiles ?? []
      : super.keyStoreConfigFiles;
  }

  protected override get keyStoreSearchDirectories(): string[] {
    return "keyStoreSearchDirectories" in this.overrides
      ? this.overrides.keyStoreSearchDirectories ?? []
      : super.keyStoreSearchDirectories;
  }
}

class FilesystemBackedWorkBuddyAdapter extends WorkBuddyAdapter {
  constructor(
    private readonly overrides: {
      configFile?: string | null;
      mcpFile?: string | null;
      pluginSkillsDirectory?: string | null;
      skillsDirectory?: string | null;
      sharedSkillsDirectories?: string[];
    },
  ) {
    super({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === this.overrides.configFile) {
          return JSON.stringify({
            enabledPlugins: {
              "plugin-alpha@marketplace-one": true,
              "plugin-disabled@marketplace-one": false,
            },
          });
        }

        if (pathValue === this.overrides.mcpFile) {
          return JSON.stringify({
            mcpServers: {
              jira: {},
              confluence: {},
              "tencent-docs": {},
              yapi: {},
              gitlab: {},
            },
          });
        }

        if (pathValue === `${this.overrides.skillsDirectory}/skill-jira/SKILL.md`) {
          return `# skill-jira

Read, create, update, and search Jira issues via skynet-base CLI.
`;
        }

        if (pathValue === `${this.overrides.skillsDirectory}/skill-confluence/SKILL.md`) {
          return `# skill-confluence

Read, create, update, and search Confluence pages via skynet-base CLI.
`;
        }

        if (pathValue === `${this.overrides.skillsDirectory}/fe-api-gen/SKILL.md`) {
          return `# fe-api-gen

Generate TypeScript API types and service functions from RAP or YAPI documentation URL.
`;
        }

        if (pathValue === `${this.overrides.skillsDirectory}/fe-mr-fixer/SKILL.md`) {
          return `# fe-mr-fixer

Fix and optimize code based on AI Code Review comments from a GitLab Merge Request.
`;
        }

        if (pathValue === `${this.overrides.skillsDirectory}/腾讯文档/SKILL.md`) {
          return `# 腾讯文档

腾讯文档（docs.qq.com）在线云文档平台。
`;
        }

        if (pathValue === `${this.overrides.pluginSkillsDirectory}/plugin-skill/SKILL.md`) {
          return `# plugin-skill

Skill from an enabled WorkBuddy plugin.
`;
        }

        if (
          pathValue ===
          `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces/marketplace-one/plugins/plugin-alpha/.codebuddy-plugin/plugin.json`
        ) {
          return JSON.stringify({
            name: "plugin-alpha",
            description: "Enabled WorkBuddy plugin.",
          });
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === this.overrides.skillsDirectory) {
          return [
            { name: "skill-jira", isDirectory: true },
            { name: "skill-confluence", isDirectory: true },
            { name: "fe-api-gen", isDirectory: true },
            { name: "fe-mr-fixer", isDirectory: true },
            { name: "腾讯文档", isDirectory: true },
          ];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces/marketplace-one/plugins/plugin-alpha/skills`) {
          return [{ name: "plugin-skill", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces/marketplace-one/plugins/plugin-alpha/.codebuddy-plugin`) {
          return [{ name: "plugin.json", isDirectory: false }];
        }

        return [];
      },
    });
  }

  protected override get skillsDirectory(): string | null {
    return this.overrides.skillsDirectory ?? null;
  }

  protected override get mcpFile(): string | null {
    return this.overrides.mcpFile ?? null;
  }

  protected override get configFile(): string | null {
    return this.overrides.configFile ?? null;
  }

  protected override get sharedSkillsDirectories(): string[] {
    return this.overrides.sharedSkillsDirectories ?? [];
  }
}

describe("CursorAdapter", () => {
  it("reports not_installed when no evidence is found", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async () => null,
      readDir: async () => [],
    });

    await expect(adapter.detect()).resolves.toMatchObject({
      id: "cursor",
      name: "Cursor",
      status: "not_installed",
      installEvidence: [],
      configLocations: [
        "/Applications/Cursor.app",
        `${process.env.HOME ?? ""}/Library/Application Support/Cursor`,
      ],
    });
  });

  it("reads config entries from Cursor JSONC settings", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async (pathValue) =>
        pathValue ===
        `${process.env.HOME ?? ""}/Library/Application Support/Cursor`,
      readFile: async (pathValue) =>
        pathValue.endsWith("/User/settings.json")
          ? `{
  "editor.formatOnSave": true,
  "github.copilot.chat.apiKey": "cursor-secret",
}`
          : null,
      readDir: async () => [],
    });

    await expect(adapter.getConfig()).resolves.toEqual([
      {
        key: "editor.formatOnSave",
        valuePreview: "true",
        valueSource: "config",
        isSecret: false,
        originFile: `${process.env.HOME ?? ""}/Library/Application Support/Cursor/User/settings.json`,
      },
      {
        key: "github.copilot.chat.apiKey",
        valuePreview: "cur****cret",
        valueRaw: "cursor-secret",
        valueSource: "config",
        isSecret: true,
        secretType: "masked",
        originFile: `${process.env.HOME ?? ""}/Library/Application Support/Cursor/User/settings.json`,
      },
    ]);
  });

  it("lists Cursor skills and MCPs from ~/.cursor sources", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/demo-skill/SKILL.md`) {
          return `# Demo Skill

Before executing ANY command, configure token:

\`\`\`bash
skynet-base key get LOG_SEARCH_TOKEN
\`\`\`

Set OPENAI_API_KEY when needed.
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.cursor/mcp.json`) {
          return `{
  "mcpServers": {
    "Filesystem": {
      "command": "npx",
      "args": ["@modelcontextprotocol/server-filesystem@latest"]
    }
  }
}`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [
            { name: "demo-skill", isDirectory: true },
            { name: "README.txt", isDirectory: false },
          ];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "demo-skill",
        kind: "skill",
        name: "demo-skill",
        description: "Before executing ANY command, configure token:",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/demo-skill/SKILL.md`,
        enabled: true,
        configHints: ["LOG_SEARCH_TOKEN"],
        configRequirements: [
          {
            key: "LOG_SEARCH_TOKEN",
            category: "manual_required",
          },
          {
            key: "OPENAI_API_KEY",
            category: "optional",
          },
        ],
      },
    ]);

    await expect(adapter.listItems("mcp")).resolves.toEqual([
      {
        id: "Filesystem",
        kind: "mcp",
        name: "Filesystem",
        source: "config",
        location: `${process.env.HOME ?? ""}/.cursor/mcp.json`,
        enabled: true,
        rawConfigRef: "mcpServers.Filesystem",
      },
    ]);
  });

  it("reuses item scans while stats are loaded in the same refresh window", async () => {
    class CountingCursorAdapter extends CursorAdapter {
      skillListCalls = 0;
      mcpListCalls = 0;
      pluginListCalls = 0;

      protected override async listSkillItems() {
        this.skillListCalls += 1;

        return [
          {
            id: "demo-skill",
            kind: "skill" as const,
            name: "demo-skill",
            source: "filesystem",
            location: "/tmp/demo-skill/SKILL.md",
            enabled: true,
          },
        ];
      }

      protected override async listMcpItems() {
        this.mcpListCalls += 1;

        return [
          {
            id: "demo-mcp",
            kind: "mcp" as const,
            name: "demo-mcp",
            source: "config",
            location: "/tmp/mcp.json",
            enabled: true,
          },
        ];
      }

      protected override async listPluginItems() {
        this.pluginListCalls += 1;

        return [
          {
            id: "plugin/demo",
            kind: "plugin" as const,
            name: "demo-plugin",
            source: "plugin",
            location: "/tmp/plugin.json",
            enabled: true,
          },
        ];
      }

      protected override async getDiscoverableSkillCount() {
        return 1;
      }

      protected override async getDiscoverableMcpCount() {
        return 1;
      }
    }

    const adapter = new CountingCursorAdapter();

    await Promise.all([
      adapter.listItems("skill"),
      adapter.listItems("mcp"),
      adapter.listItems("plugin"),
      adapter.getResourceStats(),
    ]);
    await adapter.getResourceStats();

    expect(adapter.skillListCalls).toBe(1);
    expect(adapter.mcpListCalls).toBe(1);
    expect(adapter.pluginListCalls).toBe(1);
  });

  it("lists Cursor project MCP plugins from cached plugin metadata", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "aipm-cursor-mcp-plugin-"));
    const projectRoot = join(tempRoot, "projects");
    const firstProjectMcpRoot = join(projectRoot, "project-one", "mcps");
    const secondProjectMcpRoot = join(projectRoot, "project-two", "mcps");

    try {
      await mkdir(join(firstProjectMcpRoot, "plugin-sentry-sentry"), { recursive: true });
      await mkdir(join(firstProjectMcpRoot, "plugin-sentry-sentry", "tools"), { recursive: true });
      await writeFile(
        join(firstProjectMcpRoot, "plugin-sentry-sentry", "SERVER_METADATA.json"),
        JSON.stringify({
          serverIdentifier: "plugin-sentry-sentry",
          serverName: "sentry",
        }),
        "utf8",
      );
      await writeFile(
        join(firstProjectMcpRoot, "plugin-sentry-sentry", "tools", "search_issues.json"),
        "{}",
        "utf8",
      );
      await writeFile(
        join(firstProjectMcpRoot, "plugin-sentry-sentry", "tools", "whoami.json"),
        "{}",
        "utf8",
      );

      await mkdir(join(firstProjectMcpRoot, "plugin-vercel-vercel"), { recursive: true });
      await writeFile(
        join(firstProjectMcpRoot, "plugin-vercel-vercel", "SERVER_METADATA.json"),
        JSON.stringify({
          serverIdentifier: "plugin-vercel-vercel",
          serverName: "vercel",
        }),
        "utf8",
      );

      await mkdir(join(secondProjectMcpRoot, "plugin-sentry-sentry"), { recursive: true });
      await writeFile(
        join(secondProjectMcpRoot, "plugin-sentry-sentry", "SERVER_METADATA.json"),
        JSON.stringify({
          serverIdentifier: "plugin-sentry-sentry",
          serverName: "sentry",
        }),
        "utf8",
      );

      const adapter = new FilesystemBackedCursorAdapter({
        configFile: null,
        mcpFile: null,
        skillsDirectory: null,
        sharedSkillsDirectories: [],
        projectMcpPluginsDirectory: projectRoot,
      });

      const mcps = await adapter.listItems("mcp");

      expect(mcps.map((item) => item.name)).toEqual(["sentry", "vercel"]);
      expect(mcps).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: "plugin/plugin-sentry-sentry",
            kind: "mcp",
            name: "sentry",
            source: "plugin",
            description: "Cursor 项目 MCP 插件，提供 2 个工具：search_issues、whoami。",
            rawConfigRef: "projectMcpPlugins.plugin-sentry-sentry",
          }),
          expect.objectContaining({
            id: "plugin/plugin-vercel-vercel",
            kind: "mcp",
            name: "vercel",
            source: "plugin",
            rawConfigRef: "projectMcpPlugins.plugin-vercel-vercel",
          }),
        ]),
      );

      await expect(adapter.listItems("plugin")).resolves.toEqual([
        expect.objectContaining({
          id: "plugin/plugin-sentry-sentry",
          kind: "plugin",
          name: "sentry",
          source: "plugin",
          description: "Cursor 项目 MCP 插件，提供 2 个工具：search_issues、whoami。",
          rawConfigRef: "projectMcpPlugins.plugin-sentry-sentry",
        }),
        expect.objectContaining({
          id: "plugin/plugin-vercel-vercel",
          kind: "plugin",
          name: "vercel",
          source: "plugin",
          rawConfigRef: "projectMcpPlugins.plugin-vercel-vercel",
        }),
      ]);
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("merges shared global skills into platform skill listing", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/platform-skill/SKILL.md`) {
          return "# Platform Skill";
        }

        if (pathValue === `${process.env.HOME ?? ""}/.agents/skills/shared-skill/SKILL.md`) {
          return "# Shared Skill";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "platform-skill", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.agents/skills`) {
          return [{ name: "shared-skill", isDirectory: true }];
        }

        return [];
      },
    });

    const skills = await adapter.listItems("skill");

    expect(skills.map((item) => item.name)).toEqual(["platform-skill", "shared-skill"]);
    expect(skills.map((item) => item.location)).toEqual([
      `${process.env.HOME ?? ""}/.cursor/skills/platform-skill/SKILL.md`,
      `${process.env.HOME ?? ""}/.agents/skills/shared-skill/SKILL.md`,
    ]);
  });

  it("deduplicates identical skills between platform-local and shared directories", async () => {
    const localSkillPath = `${process.env.HOME ?? ""}/.cursor/skills/skill-jira/SKILL.md`;
    const sharedSkillPath = `${process.env.HOME ?? ""}/.agents/skills/skill-jira/SKILL.md`;
    const content = `# skill-jira

Before running, configure token:
skynet-base key get JIRA_TOKEN
`;
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === localSkillPath || pathValue === sharedSkillPath) {
          return content;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "skill-jira", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.agents/skills`) {
          return [{ name: "skill-jira", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "skill-jira",
        kind: "skill",
        name: "skill-jira",
        description: "Before running, configure token:",
        ownerMcp: "skynet-base",
        source: "filesystem",
        location: localSkillPath,
        enabled: true,
        configHints: ["JIRA_TOKEN"],
        configRequirements: [
          {
            key: "JIRA_TOKEN",
            category: "manual_required",
          },
        ],
      },
    ]);
  });

  it("maps WorkBuddy skills to same-capability MCP aliases", async () => {
    const adapter = new FilesystemBackedWorkBuddyAdapter({
      skillsDirectory: `${process.env.HOME ?? ""}/.workbuddy/skills`,
      mcpFile: `${process.env.HOME ?? ""}/.workbuddy/mcp.json`,
      sharedSkillsDirectories: [],
    });

    await expect(adapter.listItems("skill")).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "skill-jira", ownerMcp: "jira" }),
        expect.objectContaining({ name: "skill-confluence", ownerMcp: "confluence" }),
        expect.objectContaining({ name: "fe-api-gen", ownerMcp: "yapi" }),
        expect.objectContaining({ name: "fe-mr-fixer", ownerMcp: "gitlab" }),
        expect.objectContaining({ name: "腾讯文档", ownerMcp: "tencent-docs" }),
      ]),
    );
  });

  it("lists enabled WorkBuddy plugin skills from marketplace plugin folders", async () => {
    const adapter = new FilesystemBackedWorkBuddyAdapter({
      configFile: `${process.env.HOME ?? ""}/.workbuddy/settings.json`,
      skillsDirectory: `${process.env.HOME ?? ""}/.workbuddy/skills`,
      mcpFile: `${process.env.HOME ?? ""}/.workbuddy/mcp.json`,
      pluginSkillsDirectory:
        `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces/marketplace-one/plugins/plugin-alpha/skills`,
      sharedSkillsDirectories: [],
    });

    await expect(adapter.listItems("skill")).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "plugin/marketplace-one/plugin-alpha/plugin-skill",
          name: "plugin-skill",
          location:
            `${process.env.HOME ?? ""}/.workbuddy/plugins/marketplaces/marketplace-one/plugins/plugin-alpha/skills/plugin-skill/SKILL.md`,
        }),
      ]),
    );

    await expect(adapter.listItems("plugin")).resolves.toEqual([
      expect.objectContaining({
        id: "plugin/marketplace-one/plugin-alpha",
        kind: "plugin",
        name: "plugin-alpha",
        source: "settings",
        rawConfigRef: "enabledPlugins.plugin-alpha@marketplace-one",
      }),
    ]);
  });

  it("migrates a skill directory into the target platform skill directory", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "aipm-skill-migration-"));
    const sourceSkillDirectory = join(tempRoot, "source", "skills", "demo-skill");
    const targetSkillRoot = join(tempRoot, "target", "skills");

    try {
      await mkdir(sourceSkillDirectory, { recursive: true });
      await writeFile(join(sourceSkillDirectory, "SKILL.md"), "# Demo Skill\n", "utf8");
      await writeFile(join(sourceSkillDirectory, "notes.md"), "extra file\n", "utf8");

      const adapter = new FilesystemBackedCursorAdapter({
        skillsDirectory: targetSkillRoot,
        sharedSkillsDirectories: [],
      });
      const item = {
        id: "demo-skill",
        kind: "skill" as const,
        name: "demo-skill",
        source: "filesystem",
        location: join(sourceSkillDirectory, "SKILL.md"),
        enabled: true,
      };

      await expect(
        adapter.buildMigrationPlan({
          sourcePlatform: "codex",
          item,
        }),
      ).resolves.toMatchObject({
        sourcePlatform: "codex",
        targetPlatform: "cursor",
        operationType: "migrate_skill",
        filesToCreate: [join(targetSkillRoot, "demo-skill")],
        conflicts: [],
      });

      await expect(
        adapter.migrate({
          sourcePlatform: "codex",
          item,
        }),
      ).resolves.toMatchObject({
        success: true,
        changedFiles: [join(targetSkillRoot, "demo-skill")],
      });
      await expect(readFile(join(targetSkillRoot, "demo-skill", "notes.md"), "utf8")).resolves.toBe(
        "extra file\n",
      );
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("migrates a JSON MCP server into a Cursor-style MCP file", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "aipm-mcp-migration-"));
    const sourceMcpFile = join(tempRoot, "source", "mcp.json");
    const targetMcpFile = join(tempRoot, "target", "mcp.json");

    try {
      await mkdir(join(tempRoot, "source"), { recursive: true });
      await writeFile(
        sourceMcpFile,
        JSON.stringify({
          mcpServers: {
            demo: {
              command: "npx",
              args: ["demo-server"],
            },
          },
        }),
        "utf8",
      );

      const adapter = new FilesystemBackedCursorAdapter({
        mcpFile: targetMcpFile,
        sharedSkillsDirectories: [],
      });
      const item = {
        id: "demo",
        kind: "mcp" as const,
        name: "demo",
        source: "config",
        location: sourceMcpFile,
        enabled: true,
        rawConfigRef: "mcpServers.demo",
      };

      await expect(
        adapter.migrate({
          sourcePlatform: "codex",
          item,
        }),
      ).resolves.toMatchObject({
        success: true,
        changedFiles: [targetMcpFile],
      });

      await expect(readFile(targetMcpFile, "utf8")).resolves.toContain('"demo"');
      await expect(readFile(targetMcpFile, "utf8")).resolves.toContain('"demo-server"');
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("migrates a JSON MCP server into Codex TOML config", async () => {
    const tempRoot = await mkdtemp(join(tmpdir(), "aipm-codex-mcp-migration-"));
    const sourceMcpFile = join(tempRoot, "source", "mcp.json");
    const targetConfigFile = join(tempRoot, "target", "config.toml");

    class FilesystemBackedCodexAdapter extends CodexAdapter {
      protected override get configFile(): string | null {
        return targetConfigFile;
      }

      protected override get sharedSkillsDirectories(): string[] {
        return [];
      }
    }

    try {
      await mkdir(join(tempRoot, "source"), { recursive: true });
      await writeFile(
        sourceMcpFile,
        JSON.stringify({
          mcpServers: {
            demo: {
              command: "npx",
              args: ["demo-server"],
              env: {
                DEMO_TOKEN: "token",
              },
            },
          },
        }),
        "utf8",
      );

      const adapter = new FilesystemBackedCodexAdapter();
      const item = {
        id: "demo",
        kind: "mcp" as const,
        name: "demo",
        source: "config",
        location: sourceMcpFile,
        enabled: true,
        rawConfigRef: "mcpServers.demo",
      };

      await expect(
        adapter.migrate({
          sourcePlatform: "cursor",
          item,
        }),
      ).resolves.toMatchObject({
        success: true,
        changedFiles: [targetConfigFile],
      });

      const parsed = parseTomlLite(await readFile(targetConfigFile, "utf8"));
      expect(parsed).toMatchObject({
        mcp_servers: {
          demo: {
            command: "npx",
            args: ["demo-server"],
            env: {
              DEMO_TOKEN: "token",
            },
          },
        },
      });
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });

  it("detects required env keys from shell env files when process env is empty", async () => {
    const previousValue = process.env.LOG_SEARCH_TOKEN;
    delete process.env.LOG_SEARCH_TOKEN;

    try {
      const adapter = new CursorAdapter({
        hasBinary: async () => false,
        hasPath: async () => false,
        readFile: async (pathValue) => {
          if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/log-search/SKILL.md`) {
            return `# log-search

Before running, configure token:
skynet-base key get LOG_SEARCH_TOKEN
`;
          }

          if (pathValue === `${process.env.HOME ?? ""}/.zshrc`) {
            return `export LOG_SEARCH_TOKEN="from-zshrc-token"
`;
          }

          return null;
        },
        readDir: async (pathValue) => {
          if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
            return [{ name: "log-search", isDirectory: true }];
          }

          return [];
        },
      });

      const config = await adapter.getConfig();
      expect(config).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: "LOG_SEARCH_TOKEN",
            valueSource: "environment",
            originFile: `${process.env.HOME ?? ""}/.zshrc`,
          }),
        ]),
      );
    } finally {
      if (previousValue === undefined) {
        delete process.env.LOG_SEARCH_TOKEN;
      } else {
        process.env.LOG_SEARCH_TOKEN = previousValue;
      }
    }
  });

  it("extracts config requirements from explicit setup context only", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/strict-skill/SKILL.md`) {
          return `# Strict Skill

Use when debugging a bug.
→ Outgoing calls: checkToken, getUserById
HAS_CONFIG=false

## 凭证配置
首次使用前必须配置以下环境变量：
- \`MCP_URL\`
- \`SEATALK_APP_ID\`

No credentials needed — only a webhook URL is required.
Set \`HTTP_PROXY\` when needed.
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "strict-skill", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "strict-skill",
        kind: "skill",
        name: "strict-skill",
        description: "Use when debugging a bug.",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/strict-skill/SKILL.md`,
        enabled: true,
        configHints: ["MCP_URL", "SEATALK_APP_ID", "WEBHOOK_URL"],
        configRequirements: [
          {
            key: "HTTP_PROXY",
            category: "optional",
          },
          {
            key: "MCP_URL",
            category: "manual_required",
          },
          {
            key: "SEATALK_APP_ID",
            category: "manual_required",
          },
          {
            key: "WEBHOOK_URL",
            category: "manual_required",
          },
        ],
      },
    ]);
  });

  it("discovers nested skill folders under the platform skills root", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/group/nested-skill/SKILL.md`) {
          return "# Nested Skill";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "group", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/group`) {
          return [{ name: "nested-skill", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "group/nested-skill",
        kind: "skill",
        name: "nested-skill",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/group/nested-skill/SKILL.md`,
        enabled: true,
        configHints: [],
        configRequirements: [],
      },
    ]);
  });

  it("merges MCP servers from mcp.json and settings.json", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/mcp.json`) {
          return `{
  "mcpServers": {
    "Filesystem": {
      "command": "npx"
    }
  }
}`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/Library/Application Support/Cursor/User/settings.json`) {
          return `{
  "mcpServers": {
    "Slack": {
      "command": "node"
    }
  }
}`;
        }

        return null;
      },
      readDir: async () => [],
    });

    await expect(adapter.listItems("mcp")).resolves.toEqual([
      {
        id: "Filesystem",
        kind: "mcp",
        name: "Filesystem",
        source: "config",
        location: `${process.env.HOME ?? ""}/.cursor/mcp.json`,
        enabled: true,
        rawConfigRef: "mcpServers.Filesystem",
      },
      {
        id: "Slack",
        kind: "mcp",
        name: "Slack",
        source: "config",
        location: `${process.env.HOME ?? ""}/Library/Application Support/Cursor/User/settings.json`,
        enabled: true,
        rawConfigRef: "mcpServers.Slack",
      },
    ]);
  });

  it("only extracts manually required configuration hints from skill docs", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/manual-skill/SKILL.md`) {
          return `## Prerequisites
Before executing ANY Jira command, automatically check and configure token:
skynet-base key get JIRA_TOKEN
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/oauth-skill/SKILL.md`) {
          return `Google OAuth is automatically configured on first use.
No manual token setup is needed.
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [
            { name: "manual-skill", isDirectory: true },
            { name: "oauth-skill", isDirectory: true },
          ];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "manual-skill",
        kind: "skill",
        name: "manual-skill",
        description: "Before executing ANY Jira command, automatically check and configure token:",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/manual-skill/SKILL.md`,
        enabled: true,
        configHints: ["JIRA_TOKEN"],
        configRequirements: [
          {
            key: "JIRA_TOKEN",
            category: "manual_required",
          },
        ],
      },
      {
        id: "oauth-skill",
        kind: "skill",
        name: "oauth-skill",
        description: "Google OAuth is automatically configured on first use.",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/oauth-skill/SKILL.md`,
        enabled: true,
        configHints: [],
        configRequirements: [],
      },
    ]);
  });

  it("extracts explicit ownerMcp from skill frontmatter metadata", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/skill-seatalk/SKILL.md`) {
          return `---
name: skill-seatalk
description: SeaTalk notifier
metadata:
  openclaw:
    ownerMcp: skynet-base
---

Run Seatalk operations.
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "skill-seatalk", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "skill-seatalk",
        kind: "skill",
        name: "skill-seatalk",
        description: "SeaTalk notifier",
        ownerMcp: "skynet-base",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/skill-seatalk/SKILL.md`,
        enabled: true,
        configHints: [],
        configRequirements: [],
      },
    ]);
  });

  it("prefers frontmatter description as skill summary", async () => {
    const adapter = new CursorAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills/frontmatter-skill/SKILL.md`) {
          return `---
name: frontmatter-skill
description: 这是一个用于校验 frontmatter 描述提取的技能。
---

本段正文不应该覆盖 frontmatter 的 description。
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.cursor/skills`) {
          return [{ name: "frontmatter-skill", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "frontmatter-skill",
        kind: "skill",
        name: "frontmatter-skill",
        description: "这是一个用于校验 frontmatter 描述提取的技能。",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.cursor/skills/frontmatter-skill/SKILL.md`,
        enabled: true,
        configHints: [],
        configRequirements: [],
      },
    ]);
  });

  it("writes the constrained preview payload to the configured preview file", async () => {
    const tempDirectory = await mkdtemp(join(tmpdir(), "cursor-preview-"));
    const previewFile = join(tempDirectory, "cursor-preview.json");
    const adapter = new FilesystemBackedCursorAdapter({
      previewFile,
    });

    try {
      const plan = await adapter.buildApplyPlan({
        itemName: "cursor-safe-preview",
        kind: "skill",
      });
      const result = await adapter.apply(plan);
      const previewPayload = JSON.parse(await readFile(previewFile, "utf8")) as {
        previewOnly: boolean;
        targetPlatform: string;
        plan: {
          warnings: string[];
        };
      };

      expect(result).toEqual({
        success: true,
        summary: `Wrote constrained Cursor preview to ${previewFile}.`,
        changedFiles: [previewFile],
      });
      expect(previewPayload.previewOnly).toBe(true);
      expect(previewPayload.targetPlatform).toBe("cursor");
      expect(previewPayload.plan.warnings).toEqual(
        expect.arrayContaining([
          "Preview only: apply writes a constrained preview file and does not touch Cursor production config.",
          "Preview target: skill 'cursor-safe-preview'.",
        ]),
      );
    } finally {
      await rm(tempDirectory, { recursive: true, force: true });
    }
  });
});

describe("CodexAdapter", () => {
  it("parses single-quoted TOML key segments and literal strings used in Codex config", () => {
    expect(
      parseTomlLite(`[mcp_servers.'Banking FE MCP']
env = { 'OPENAI_API_KEY' = 'super#secret', nested.'inner-key' = 'literal=value' }
args = ['alpha', 'beta']
`),
    ).toEqual({
      mcp_servers: {
        "Banking FE MCP": {
          env: {
            OPENAI_API_KEY: "super#secret",
            nested: {
              "inner-key": "literal=value",
            },
          },
          args: ["alpha", "beta"],
        },
      },
    });
  });

  it("lists skill folders and mcp entries from Codex filesystem-backed config", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async (pathValue) => pathValue === `${process.env.HOME ?? ""}/.codex`,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`) {
          return `model = "gpt-5.4"

[mcp_servers.alpha]
command = "npx"

[mcp_servers."Banking FE MCP".env]
OPENAI_API_KEY = "super-secret-key"
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills/refactor/SKILL.md`) {
          return "# Refactor";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills`) {
          return [
            { name: "refactor", isDirectory: true },
            { name: "notes.txt", isDirectory: false },
          ];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "refactor",
        kind: "skill",
        name: "refactor",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.codex/skills/refactor/SKILL.md`,
        enabled: true,
        configHints: [],
        configRequirements: [],
      },
    ]);

    await expect(adapter.listItems("mcp")).resolves.toEqual([
      {
        id: "alpha",
        kind: "mcp",
        name: "alpha",
        source: "config",
        location: `${process.env.HOME ?? ""}/.codex/config.toml`,
        enabled: true,
        rawConfigRef: "mcp_servers.alpha",
      },
      {
        id: "Banking FE MCP",
        kind: "mcp",
        name: "Banking FE MCP",
        source: "config",
        location: `${process.env.HOME ?? ""}/.codex/config.toml`,
        enabled: true,
        rawConfigRef: 'mcp_servers."Banking FE MCP"',
      },
    ]);

    await expect(adapter.getConfig()).resolves.toEqual(
      expect.arrayContaining([
        {
          key: "model",
          valuePreview: "gpt-5.4",
          valueSource: "config",
          isSecret: false,
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
        {
          key: 'mcp_servers."Banking FE MCP".env.OPENAI_API_KEY',
          valuePreview: "sup****-key",
          valueRaw: "super-secret-key",
          valueSource: "config",
          isSecret: true,
          secretType: "masked",
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
      ]),
    );
  });

  it("aggregates Codex skills from ~/.codex and plugin cache skills folders", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async () => true,
      readFile: async (pathValue) => {
        if (
          pathValue ===
          `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/.codex-plugin/plugin.json`
        ) {
          return JSON.stringify({
            name: "figma-agent-tools",
            description: "Figma workflows for design implementation.",
            interface: {
              displayName: "Figma",
              shortDescription: "Design-to-code workflows",
            },
          });
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`) {
          return `model = "gpt-5.4"
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills/refactor/SKILL.md`) {
          return "# refactor";
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills/shared/SKILL.md`) {
          return "# shared from codex";
        }

        if (
          pathValue ===
          `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/skills/figma-use/SKILL.md`
        ) {
          return "# figma-use";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills`) {
          return [
            { name: "refactor", isDirectory: true },
            { name: "shared", isDirectory: true },
          ];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache`) {
          return [{ name: "openai-curated", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated`) {
          return [{ name: "figma", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma`) {
          return [{ name: "hash123", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123`) {
          return [
            { name: ".codex-plugin", isDirectory: true },
            { name: "skills", isDirectory: true },
          ];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/.codex-plugin`) {
          return [{ name: "plugin.json", isDirectory: false }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/skills`) {
          return [{ name: "figma-use", isDirectory: true }];
        }

        return [];
      },
    });

    const skills = await adapter.listItems("skill");

    expect(skills.map((item) => item.name)).toEqual([
      "figma-use",
      "refactor",
      "shared",
    ]);
    expect(skills.filter((item) => item.name === "shared")).toHaveLength(1);
    expect(skills.find((item) => item.name === "shared")?.location).toBe(
      `${process.env.HOME ?? ""}/.codex/skills/shared/SKILL.md`,
    );

    await expect(adapter.listItems("plugin")).resolves.toEqual([
      expect.objectContaining({
        id: "plugin/openai-curated/figma",
        kind: "plugin",
        name: "Figma",
        source: "plugin-cache",
        location:
          `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/.codex-plugin/plugin.json`,
        rawConfigRef: "plugins.openai-curated.figma",
      }),
    ]);
  });

  it("keeps same-name skills from different Codex sources without dropping entries", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async () => true,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`) {
          return `model = "gpt-5.4"
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills/common/SKILL.md`) {
          return "# common local";
        }

        if (
          pathValue ===
          `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/skills/common/SKILL.md`
        ) {
          return "# common plugin";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.codex/skills`) {
          return [{ name: "common", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache`) {
          return [{ name: "openai-curated", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated`) {
          return [{ name: "figma", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma`) {
          return [{ name: "hash123", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123`) {
          return [{ name: "skills", isDirectory: true }];
        }

        if (pathValue === `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/skills`) {
          return [{ name: "common", isDirectory: true }];
        }

        return [];
      },
    });

    const skills = await adapter.listItems("skill");
    const commonSkills = skills.filter((item) => item.name === "common");

    expect(commonSkills).toHaveLength(2);
    expect(new Set(commonSkills.map((item) => item.id)).size).toBe(2);
    expect(commonSkills.map((item) => item.location).sort()).toEqual([
      `${process.env.HOME ?? ""}/.codex/plugins/cache/openai-curated/figma/hash123/skills/common/SKILL.md`,
      `${process.env.HOME ?? ""}/.codex/skills/common/SKILL.md`,
    ]);
  });

  it("detects configured requirements from environment variables", async () => {
    const previousToken = process.env.LOG_SEARCH_TOKEN;
    process.env.LOG_SEARCH_TOKEN = "env-ready-token";

    try {
      const adapter = new CodexAdapter({
        hasBinary: async () => false,
        hasPath: async () => true,
        readFile: async (pathValue) => {
          if (pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`) {
            return `model = "gpt-5.4"
`;
          }

          if (pathValue === `${process.env.HOME ?? ""}/.codex/skills/log-search/SKILL.md`) {
            return `# log-search

Before running, configure token:
codex key get LOG_SEARCH_TOKEN
`;
          }

          return null;
        },
        readDir: async (pathValue) => {
          if (pathValue === `${process.env.HOME ?? ""}/.codex/skills`) {
            return [{ name: "log-search", isDirectory: true }];
          }

          return [];
        },
      });

      const config = await adapter.getConfig();
      expect(config).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: "LOG_SEARCH_TOKEN",
            valueSource: "environment",
            originFile: "process.env",
          }),
        ]),
      );
    } finally {
      if (previousToken === undefined) {
        delete process.env.LOG_SEARCH_TOKEN;
      } else {
        process.env.LOG_SEARCH_TOKEN = previousToken;
      }
    }
  });

  it("discovers required keys from independent JSON key stores under search roots", async () => {
    const previousSeatalkSecret = process.env.SEATALK_APP_SECRET;
    delete process.env.SEATALK_APP_SECRET;

    const tempDirectory = await mkdtemp(join(tmpdir(), "adapters-key-store-discovery-"));
    const skillsDirectory = join(tempDirectory, "skills");
    const skillDirectory = join(skillsDirectory, "skill-seatalk");
    const credentialDirectory = join(tempDirectory, "vault", "prod");
    const credentialFile = join(credentialDirectory, "credentials.json");

    try {
      await mkdir(skillDirectory, { recursive: true });
      await mkdir(credentialDirectory, { recursive: true });
      await writeFile(
        join(skillDirectory, "SKILL.md"),
        `---
name: skill-seatalk
metadata:
  openclaw:
    requires: { env: ['SEATALK_APP_SECRET'] }
---
`,
      );
      await writeFile(
        credentialFile,
        `{
  "SEATALK_APP_SECRET": "independent-secret-value"
}
`,
      );

      const adapter = new FilesystemBackedCursorAdapter({
        configFile: null,
        mcpFile: null,
        skillsDirectory,
        sharedSkillsDirectories: [],
        environmentConfigFiles: [],
        credentialValueFiles: [],
        keyStoreConfigFiles: [],
        keyStoreSearchDirectories: [tempDirectory],
      });

      const config = await adapter.getConfig();
      expect(config).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: "SEATALK_APP_SECRET",
            valuePreview: "ind****alue",
            valueRaw: "independent-secret-value",
            isSecret: true,
            secretType: "masked",
            originFile: credentialFile,
            valueSource: "environment",
          }),
        ]),
      );
    } finally {
      if (previousSeatalkSecret === undefined) {
        delete process.env.SEATALK_APP_SECRET;
      } else {
        process.env.SEATALK_APP_SECRET = previousSeatalkSecret;
      }

      await rm(tempDirectory, { recursive: true, force: true });
    }
  });

  it("masks secret keys inside valid TOML inline tables", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async (pathValue) => pathValue === `${process.env.HOME ?? ""}/.codex`,
      readFile: async (pathValue) =>
        pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`
          ? `[mcp_servers.alpha]
env = { OPENAI_API_KEY = "super-secret", TOKEN = "abc" }
`
          : null,
      readDir: async () => [],
    });

    await expect(adapter.getConfig()).resolves.toEqual(
      expect.arrayContaining([
        {
          key: "mcp_servers.alpha.env.OPENAI_API_KEY",
          valuePreview: "sup****cret",
          valueRaw: "super-secret",
          valueSource: "config",
          isSecret: true,
          secretType: "masked",
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
        {
          key: "mcp_servers.alpha.env.TOKEN",
          valuePreview: "****",
          valueRaw: "abc",
          valueSource: "config",
          isSecret: true,
          secretType: "masked",
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
      ]),
    );
  });

  it("masks secrets inside inline tables when TOML uses single-quoted literals and keys", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async (pathValue) => pathValue === `${process.env.HOME ?? ""}/.codex`,
      readFile: async (pathValue) =>
        pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`
          ? `[mcp_servers.'Banking FE MCP']
env = { 'OPENAI_API_KEY' = 'super#secret', nested.'inner-key' = 'literal=value' }
args = ['alpha', 'beta']
`
          : null,
      readDir: async () => [],
    });

    await expect(adapter.getConfig()).resolves.toEqual(
      expect.arrayContaining([
        {
          key: 'mcp_servers."Banking FE MCP".env.OPENAI_API_KEY',
          valuePreview: "sup****cret",
          valueRaw: "super#secret",
          valueSource: "config",
          isSecret: true,
          secretType: "masked",
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
        {
          key: 'mcp_servers."Banking FE MCP".env.nested.inner-key',
          valuePreview: "literal=value",
          valueSource: "config",
          isSecret: false,
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
        {
          key: 'mcp_servers."Banking FE MCP".args',
          valuePreview: '["alpha","beta"]',
          valueSource: "config",
          isSecret: false,
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
      ]),
    );
  });

  it("parses multiline arrays in Codex MCP config entries", async () => {
    const adapter = new CodexAdapter({
      hasBinary: async () => false,
      hasPath: async (pathValue) => pathValue === `${process.env.HOME ?? ""}/.codex`,
      readFile: async (pathValue) =>
        pathValue === `${process.env.HOME ?? ""}/.codex/config.toml`
          ? `[mcp_servers.alpha]
command = "npx"
args = [
  "a",
  "b"
]
`
          : null,
      readDir: async () => [],
    });

    await expect(adapter.getConfig()).resolves.toEqual(
      expect.arrayContaining([
        {
          key: "mcp_servers.alpha.command",
          valuePreview: "npx",
          valueSource: "config",
          isSecret: false,
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
        {
          key: "mcp_servers.alpha.args",
          valuePreview: '["a","b"]',
          valueSource: "config",
          isSecret: false,
          originFile: `${process.env.HOME ?? ""}/.codex/config.toml`,
        },
      ]),
    );
  });
});

describe("GlobalSkillsAdapter", () => {
  it("lists global shared skills from ~/.agents/skills and does not expose MCPs", async () => {
    const adapter = new GlobalSkillsAdapter({
      hasBinary: async () => false,
      hasPath: async () => true,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.agents/skills/skill-google-sheet/SKILL.md`) {
          return `# skill-google-sheet

Before running, configure token:
codex key get GOOGLE_SHEET_TOKEN
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.agents/skills`) {
          return [{ name: "skill-google-sheet", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "skill-google-sheet",
        kind: "skill",
        name: "skill-google-sheet",
        description: "Before running, configure token:",
        ownerMcp: "skynet-base",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.agents/skills/skill-google-sheet/SKILL.md`,
        enabled: true,
        configHints: ["GOOGLE_SHEET_TOKEN"],
        configRequirements: [
          {
            key: "GOOGLE_SHEET_TOKEN",
            category: "manual_required",
          },
        ],
      },
    ]);

    await expect(adapter.listItems("mcp")).resolves.toEqual([]);
  });
});

describe("ClaudeCodeAdapter", () => {
  it("returns not_installed when claude binary is missing even if config paths exist", async () => {
    const adapter = new ClaudeCodeAdapter({
      hasBinary: async () => false,
      hasPath: async () => true,
      readFile: async () => null,
      readDir: async () => [],
    });

    await expect(adapter.detect()).resolves.toEqual({
      id: "claude-code",
      name: "Claude Code",
      status: "not_installed",
      installEvidence: [],
      configLocations: [
        `${process.env.HOME ?? ""}/.claude`,
        `${process.env.HOME ?? ""}/.config/claude-code`,
      ],
      supportedCapabilities: ["skills", "mcps", "plugins", "config", "apply"],
    });
  });

  it("returns installed when claude binary exists", async () => {
    const adapter = new ClaudeCodeAdapter({
      hasBinary: async () => true,
      hasPath: async () => false,
      readFile: async () => null,
      readDir: async () => [],
    });

    await expect(adapter.detect()).resolves.toEqual({
      id: "claude-code",
      name: "Claude Code",
      status: "installed",
      installEvidence: ["binary:claude"],
      configLocations: [
        `${process.env.HOME ?? ""}/.claude`,
        `${process.env.HOME ?? ""}/.config/claude-code`,
      ],
      supportedCapabilities: ["skills", "mcps", "plugins", "config", "apply"],
    });
  });

  it("reads MCP entries only from Claude config locations without leaking Cursor MCP config", async () => {
    const adapter = new ClaudeCodeAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.claude/settings.json`) {
          return `{
  "mcpServers": {
    "claude-alpha": {
      "command": "npx"
    }
  }
}`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.claude/mcp.json`) {
          return `{
  "mcpServers": {
    "claude-beta": {
      "command": "node"
    }
  }
}`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.cursor/mcp.json`) {
          return `{
  "mcpServers": {
    "cursor-leak": {
      "command": "node"
    }
  }
}`;
        }

        return null;
      },
      readDir: async () => [],
    });

    await expect(adapter.listItems("mcp")).resolves.toEqual([
      {
        id: "claude-alpha",
        kind: "mcp",
        name: "claude-alpha",
        source: "config",
        location: `${process.env.HOME ?? ""}/.claude/settings.json`,
        enabled: true,
        rawConfigRef: "mcpServers.claude-alpha",
      },
      {
        id: "claude-beta",
        kind: "mcp",
        name: "claude-beta",
        source: "config",
        location: `${process.env.HOME ?? ""}/.claude/mcp.json`,
        enabled: true,
        rawConfigRef: "mcpServers.claude-beta",
      },
    ]);

    const configEntries = await adapter.getConfig();
    expect(configEntries.some((entry) => entry.key.includes("cursor-leak"))).toBe(false);
    expect(
      configEntries.every(
        (entry) => entry.originFile !== `${process.env.HOME ?? ""}/.cursor/mcp.json`,
      ),
    ).toBe(true);
  });
});

describe("WorkBuddyAdapter", () => {
  it("reports not_installed when no workbuddy evidence is found", async () => {
    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async () => null,
      readDir: async () => [],
    });

    await expect(adapter.detect()).resolves.toEqual({
      id: "workbuddy",
      name: "WorkBuddy",
      status: "not_installed",
      installEvidence: [],
      configLocations: [
        "/Applications/WorkBuddy.app",
        `${process.env.HOME ?? ""}/Library/Application Support/WorkBuddy`,
      ],
      supportedCapabilities: ["skills", "mcps", "plugins", "config", "apply"],
    });
  });

  it("lists skills and MCP entries from ~/.workbuddy sources", async () => {
    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/wb-skill/SKILL.md`) {
          return `# WorkBuddy Skill

Before executing ANY command, configure token:
workbuddy key get WORKBUDDY_TOKEN
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/settings.json`) {
          return `{
  "mcpServers": {
    "wb-settings-server": {
      "command": "node"
    }
  }
}`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/mcp.json`) {
          return `{
  "mcpServers": {
    "wb-file-server": {
      "command": "npx"
    }
  }
}`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.cursor/mcp.json`) {
          return `{
  "mcpServers": {
    "cursor-leak": {
      "command": "node"
    }
  }
}`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [{ name: "wb-skill", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      {
        id: "wb-skill",
        kind: "skill",
        name: "wb-skill",
        description: "Before executing ANY command, configure token:",
        source: "filesystem",
        location: `${process.env.HOME ?? ""}/.workbuddy/skills/wb-skill/SKILL.md`,
        enabled: true,
        configHints: ["WORKBUDDY_TOKEN"],
        configRequirements: [
          {
            key: "WORKBUDDY_TOKEN",
            category: "manual_required",
          },
        ],
      },
    ]);

    await expect(adapter.listItems("mcp")).resolves.toEqual([
      {
        id: "wb-file-server",
        kind: "mcp",
        name: "wb-file-server",
        source: "config",
        location: `${process.env.HOME ?? ""}/.workbuddy/mcp.json`,
        enabled: true,
        rawConfigRef: "mcpServers.wb-file-server",
      },
      {
        id: "wb-settings-server",
        kind: "mcp",
        name: "wb-settings-server",
        source: "config",
        location: `${process.env.HOME ?? ""}/.workbuddy/settings.json`,
        enabled: true,
        rawConfigRef: "mcpServers.wb-settings-server",
      },
    ]);
  });

  it("extracts frontmatter env requirements from workbuddy skills", async () => {
    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/tencentmap-lbs-skill/SKILL.md`) {
          return `---
name: tencentmap-lbs-skill
metadata:
  clawdbot:
    requires:
      env:
        - TMAP_WEBSERVICE_KEY
---
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/tencent-docs/SKILL.md`) {
          return `---
name: tencent-docs
metadata:
  clawdbot:
    primaryEnv: TENCENT_DOCS_TOKEN
---
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [
            { name: "tencentmap-lbs-skill", isDirectory: true },
            { name: "tencent-docs", isDirectory: true },
          ];
        }

        return [];
      },
    });

    const items = await adapter.listItems("skill");
    const tencentDocs = items.find((item) => item.name === "tencent-docs");
    const tencentMap = items.find((item) => item.name === "tencentmap-lbs-skill");

    expect(tencentDocs).toMatchObject({
      configHints: ["TENCENT_DOCS_TOKEN"],
      configRequirements: [
        {
          key: "TENCENT_DOCS_TOKEN",
          category: "manual_required",
        },
      ],
    });

    expect(tencentMap).toMatchObject({
      configHints: ["TMAP_WEBSERVICE_KEY"],
      configRequirements: [
        {
          key: "TMAP_WEBSERVICE_KEY",
          category: "manual_required",
        },
      ],
    });
  });

  it("extracts inline frontmatter requires.env list for ima skills", async () => {
    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/腾讯ima/SKILL.md`) {
          return `---
name: ima-skills
metadata:
  openclaw:
    requires: { env: ['IMA_OPENAPI_CLIENTID', 'IMA_OPENAPI_APIKEY'] }
    primaryEnv: 'IMA_OPENAPI_CLIENTID'
---
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [{ name: "腾讯ima", isDirectory: true }];
        }

        return [];
      },
    });

    await expect(adapter.listItems("skill")).resolves.toEqual([
      expect.objectContaining({
        name: "腾讯ima",
        configHints: ["IMA_OPENAPI_APIKEY", "IMA_OPENAPI_CLIENTID"],
        configRequirements: [
          {
            key: "IMA_OPENAPI_APIKEY",
            category: "manual_required",
          },
          {
            key: "IMA_OPENAPI_CLIENTID",
            category: "manual_required",
          },
        ],
      }),
    ]);
  });

  it("does not infer generic USER_EMAIL requirement for QQ邮箱 skill", async () => {
    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/QQ邮箱/SKILL.md`) {
          return `# QQ 邮箱收发

## 凭证（环境变量）

账号与授权码仅从环境变量读取：

- \`QQ_EMAIL_ACCOUNT\`
- \`QQ_EMAIL_AUTH_CODE\`
`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [{ name: "QQ邮箱", isDirectory: true }];
        }

        return [];
      },
    });

    const [qqMailSkill] = await adapter.listItems("skill");
    const keys = qqMailSkill?.configRequirements?.map((item) => item.key) ?? [];

    expect(keys).toContain("QQ_EMAIL_ACCOUNT");
    expect(keys).toContain("QQ_EMAIL_AUTH_CODE");
    expect(keys).not.toContain("USER_EMAIL");
  });

  it("loads IMA credentials from ~/.config/ima value files as configured entries", async () => {
    const previousClientId = process.env.IMA_OPENAPI_CLIENTID;
    const previousApiKey = process.env.IMA_OPENAPI_APIKEY;
    delete process.env.IMA_OPENAPI_CLIENTID;
    delete process.env.IMA_OPENAPI_APIKEY;

    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/腾讯ima/SKILL.md`) {
          return `---
name: ima-skills
metadata:
  openclaw:
    requires: { env: ['IMA_OPENAPI_CLIENTID', 'IMA_OPENAPI_APIKEY'] }
---
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.config/ima/client_id`) {
          return "ima-client-id\n";
        }

        if (pathValue === `${process.env.HOME ?? ""}/.config/ima/api_key`) {
          return "ima-api-key\n";
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [{ name: "腾讯ima", isDirectory: true }];
        }

        return [];
      },
    });

    try {
      const configEntries = await adapter.getConfig();
      expect(configEntries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: "IMA_OPENAPI_CLIENTID",
            valuePreview: "ima-client-id",
            originFile: `${process.env.HOME ?? ""}/.config/ima/client_id`,
            valueSource: "environment",
          }),
          expect.objectContaining({
            key: "IMA_OPENAPI_APIKEY",
            valuePreview: "ima****-key",
            valueRaw: "ima-api-key",
            isSecret: true,
            originFile: `${process.env.HOME ?? ""}/.config/ima/api_key`,
            valueSource: "environment",
          }),
        ]),
      );
    } finally {
      if (previousClientId === undefined) {
        delete process.env.IMA_OPENAPI_CLIENTID;
      } else {
        process.env.IMA_OPENAPI_CLIENTID = previousClientId;
      }

      if (previousApiKey === undefined) {
        delete process.env.IMA_OPENAPI_APIKEY;
      } else {
        process.env.IMA_OPENAPI_APIKEY = previousApiKey;
      }
    }
  });

  it("loads Seatalk credentials from ~/.skynet-cli/tokens.json as configured entries", async () => {
    const previousAppId = process.env.SEATALK_APP_ID;
    const previousAppSecret = process.env.SEATALK_APP_SECRET;
    delete process.env.SEATALK_APP_ID;
    delete process.env.SEATALK_APP_SECRET;

    const adapter = new WorkBuddyAdapter({
      hasBinary: async () => false,
      hasPath: async () => false,
      readFile: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills/skill-seatalk/SKILL.md`) {
          return `---
name: skill-seatalk
metadata:
  openclaw:
    requires: { env: ['SEATALK_APP_ID', 'SEATALK_APP_SECRET'] }
---
`;
        }

        if (pathValue === `${process.env.HOME ?? ""}/.skynet-cli/tokens.json`) {
          return `{
  "SEATALK_APP_ID": "seatalk-app-id",
  "SEATALK_APP_SECRET": "seatalk-app-secret"
}`;
        }

        return null;
      },
      readDir: async (pathValue) => {
        if (pathValue === `${process.env.HOME ?? ""}/.workbuddy/skills`) {
          return [{ name: "skill-seatalk", isDirectory: true }];
        }

        return [];
      },
    });

    try {
      const configEntries = await adapter.getConfig();
      expect(configEntries).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            key: "SEATALK_APP_ID",
            valuePreview: "seatalk-app-id",
            originFile: `${process.env.HOME ?? ""}/.skynet-cli/tokens.json`,
            valueSource: "environment",
          }),
          expect.objectContaining({
            key: "SEATALK_APP_SECRET",
            valuePreview: "sea****cret",
            valueRaw: "seatalk-app-secret",
            isSecret: true,
            secretType: "masked",
            originFile: `${process.env.HOME ?? ""}/.skynet-cli/tokens.json`,
            valueSource: "environment",
          }),
        ]),
      );
    } finally {
      if (previousAppId === undefined) {
        delete process.env.SEATALK_APP_ID;
      } else {
        process.env.SEATALK_APP_ID = previousAppId;
      }

      if (previousAppSecret === undefined) {
        delete process.env.SEATALK_APP_SECRET;
      } else {
        process.env.SEATALK_APP_SECRET = previousAppSecret;
      }
    }
  });
});

describe("filesystem defaults", () => {
  it("returns false only for missing-style access errors and rethrows other access failures", async () => {
    const tempDirectory = await mkdtemp(join(tmpdir(), "adapters-detect-path-"));
    const filePath = join(tempDirectory, "marker.txt");
    const loopPath = join(tempDirectory, "loop");

    try {
      await writeFile(filePath, "marker");
      await symlink("loop", loopPath);

      await expect(detectPath(join(tempDirectory, "missing"))).resolves.toBe(false);
      await expect(detectPath(join(filePath, "child"))).resolves.toBe(false);
      await expect(detectPath(loopPath)).rejects.toMatchObject({ code: "ELOOP" });
    } finally {
      await rm(tempDirectory, { recursive: true, force: true });
    }
  });

  it("treats only missing-style readFile failures as empty config results", async () => {
    const tempDirectory = await mkdtemp(join(tmpdir(), "adapters-read-file-"));
    const filePath = join(tempDirectory, "marker.txt");
    const loopPath = join(tempDirectory, "loop");

    try {
      await writeFile(filePath, "marker");
      await symlink("loop", loopPath);

      await expect(
        new FilesystemBackedCursorAdapter({
          configFile: join(tempDirectory, "missing.json"),
          mcpFile: null,
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).getConfig(),
      ).resolves.toEqual([]);

      await expect(
        new FilesystemBackedCursorAdapter({
          configFile: join(filePath, "settings.json"),
          mcpFile: null,
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).getConfig(),
      ).resolves.toEqual([]);

      await expect(
        new FilesystemBackedCursorAdapter({
          configFile: loopPath,
          mcpFile: null,
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).getConfig(),
      ).rejects.toMatchObject({ code: "ELOOP" });
    } finally {
      await rm(tempDirectory, { recursive: true, force: true });
    }
  });

  it("treats only missing-style readDir failures as empty skill results", async () => {
    const tempDirectory = await mkdtemp(join(tmpdir(), "adapters-read-dir-"));
    const filePath = join(tempDirectory, "marker.txt");
    const loopPath = join(tempDirectory, "loop");

    try {
      await writeFile(filePath, "marker");
      await symlink("loop", loopPath);

      await expect(
        new FilesystemBackedCursorAdapter({
          skillsDirectory: join(tempDirectory, "missing"),
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).listItems("skill"),
      ).resolves.toEqual([]);

      await expect(
        new FilesystemBackedCursorAdapter({
          skillsDirectory: filePath,
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).listItems("skill"),
      ).resolves.toEqual([]);

      await expect(
        new FilesystemBackedCursorAdapter({
          skillsDirectory: loopPath,
          sharedSkillsDirectories: [],
          environmentConfigFiles: [],
          credentialValueFiles: [],
          keyStoreConfigFiles: [],
          keyStoreSearchDirectories: [],
        }).listItems("skill"),
      ).rejects.toMatchObject({ code: "ELOOP" });
    } finally {
      await rm(tempDirectory, { recursive: true, force: true });
    }
  });
});
