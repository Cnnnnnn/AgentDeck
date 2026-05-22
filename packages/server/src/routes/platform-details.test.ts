import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationResult,
  Platform,
  PlatformAdapter,
  PlatformResourceStats,
} from "@ai-platform-manager/core";
import { PlatformManager } from "@ai-platform-manager/core";

import { registerPlatformDetailsRoutes } from "./platform-details.js";

const TEST_ITEMS_BY_KIND: Record<ExtensionKind, ExtensionItem[]> = {
  skill: [
    {
      id: "test-skill",
      kind: "skill",
      name: "test-skill",
      source: "filesystem",
      location: "/tmp/test/skills/test-skill/SKILL.md",
      enabled: true,
      ownerMcp: "test-mcp",
      rawConfigRef: "service.apiKey",
      configRequirements: [
        {
          key: "service.apiKey",
          category: "manual_required",
        },
      ],
    },
  ],
  mcp: [
    {
      id: "test-mcp",
      kind: "mcp",
      name: "test-mcp",
      source: "settings",
      location: "/tmp/test/mcp.json",
      enabled: true,
      rawConfigRef: "service.apiKey",
    },
  ],
  plugin: [
    {
      id: "test-plugin",
      kind: "plugin",
      name: "test-plugin",
      source: "plugin",
      location: "/tmp/test/plugins/test-plugin/plugin.json",
      enabled: true,
      pluginKey: "test-plugin",
    },
  ],
};

class TestDetailsAdapter implements PlatformAdapter {
  readonly id = "test";

  async detect(): Promise<Platform> {
    return {
      id: this.id,
      name: "Test",
      status: "installed",
      installEvidence: ["test"],
      configLocations: ["/tmp/settings.json"],
      supportedCapabilities: ["skills", "mcps", "plugins", "config"],
    };
  }

  getOverview(): Promise<Platform> {
    return this.detect();
  }

  async listItems(kind: ExtensionKind): Promise<ExtensionItem[]> {
    return TEST_ITEMS_BY_KIND[kind];
  }

  async getConfig(): Promise<ConfigEntry[]> {
    return [
      {
        key: "plain.setting",
        valuePreview: "visible",
        valueSource: "config",
        isSecret: false,
        originFile: "/tmp/settings.json",
      },
      {
        key: "service.apiKey",
        valuePreview: "sec****key",
        valueRaw: "secret-api-key",
        valueSource: "config",
        isSecret: true,
        secretType: "masked",
        originFile: "/tmp/settings.json",
      },
    ];
  }

  async getResourceStats(): Promise<PlatformResourceStats> {
    return {
      skills: { enabled: 0, discoverable: 0 },
      mcps: { enabled: 0, discoverable: 0 },
      plugins: { enabled: 0, discoverable: 0 },
    };
  }

  async buildApplyPlan(_input: BuildApplyPlanInput): Promise<ApplyPlan> {
    throw new Error("not implemented");
  }

  async apply(_plan: ApplyPlan): Promise<ApplyResult> {
    throw new Error("not implemented");
  }

  async buildMigrationPlan(): Promise<MigrationPlan> {
    throw new Error("not implemented");
  }

  async migrate(): Promise<MigrationResult> {
    throw new Error("not implemented");
  }
}

function buildDetailsTestApp() {
  const app = Fastify();
  registerPlatformDetailsRoutes(app, new PlatformManager([new TestDetailsAdapter()]));

  return app;
}

describe("GET /platforms/:id/config", () => {
  it("returns only masked config entries without raw secret values", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/config",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([
      {
        key: "plain.setting",
        valuePreview: "visible",
        valueSource: "config",
        isSecret: false,
        originFile: "/tmp/settings.json",
      },
      {
        key: "service.apiKey",
        valuePreview: "sec****key",
        valueSource: "config",
        isSecret: true,
        secretType: "masked",
        originFile: "/tmp/settings.json",
      },
    ]);
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
  });
});

describe("GET /platforms/:id/snapshot", () => {
  it("returns a sanitized one-shot platform detail snapshot", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/snapshot",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      platform: expect.objectContaining({
        id: "test",
        name: "Test",
      }),
      skills: TEST_ITEMS_BY_KIND.skill,
      mcps: TEST_ITEMS_BY_KIND.mcp,
      plugins: TEST_ITEMS_BY_KIND.plugin,
      stats: {
        skills: { enabled: 0, discoverable: 0 },
        mcps: { enabled: 0, discoverable: 0 },
        plugins: { enabled: 0, discoverable: 0 },
      },
      generatedAt: expect.any(String),
    });
    expect(response.json().config).toEqual([
      {
        key: "plain.setting",
        valuePreview: "visible",
        valueSource: "config",
        isSecret: false,
        originFile: "/tmp/settings.json",
      },
      {
        key: "service.apiKey",
        valuePreview: "sec****key",
        valueSource: "config",
        isSecret: true,
        secretType: "masked",
        originFile: "/tmp/settings.json",
      },
    ]);
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
    expect(JSON.stringify(response.json())).not.toContain("valueRaw");
  });
});

describe("GET /platforms/:id/graph", () => {
  it("returns graph nodes, edges, and stats without exposing raw secret values", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/graph",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      platformId: "test",
      generatedAt: expect.any(String),
      nodes: expect.arrayContaining([
        expect.objectContaining({ id: "platform:test", kind: "platform" }),
        expect.objectContaining({ id: "plugin:test:test-plugin", kind: "plugin" }),
        expect.objectContaining({ id: "mcp:test:test-mcp", kind: "mcp" }),
        expect.objectContaining({ id: "skill:test:test-skill", kind: "skill" }),
        expect.objectContaining({
          id: "secret:test:%2Ftmp%2Fsettings.json%3Aservice.apiKey",
          kind: "secret",
          name: "service.apiKey",
        }),
      ]),
      edges: expect.arrayContaining([
        expect.objectContaining({
          from: "platform:test",
          to: "plugin:test:test-plugin",
          type: "contains",
          reason: "platform_inventory",
        }),
        expect.objectContaining({
          from: "mcp:test:test-mcp",
          to: "skill:test:test-skill",
          type: "owns",
          reason: "explicit_owner_mcp",
        }),
        expect.objectContaining({
          from: "skill:test:test-skill",
          to: "secret:test:%2Ftmp%2Fsettings.json%3Aservice.apiKey",
          type: "requires_config",
          reason: "config_requirement",
        }),
      ]),
      stats: expect.objectContaining({
        platformCount: 1,
        pluginCount: 1,
        mcpCount: 1,
        skillCount: 1,
        configCount: 1,
        secretCount: 1,
      }),
    });
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
    expect(JSON.stringify(response.json())).not.toContain("valueRaw");
  });

  it("returns 404 for unknown platforms", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/unknown/graph",
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("GET /platforms/:id/health", () => {
  it("returns sanitized health details without exposing raw secret values", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/test/health",
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      platformId: "test",
      generatedAt: expect.any(String),
      summary: expect.objectContaining({
        blockerCount: 0,
        warningCount: 0,
        healthyCount: 1,
      }),
      issues: expect.arrayContaining([
        expect.objectContaining({
          severity: "healthy",
          category: "healthy_dependency",
        }),
      ]),
    });
    expect(JSON.stringify(response.json())).not.toContain("secret-api-key");
    expect(JSON.stringify(response.json())).not.toContain("valueRaw");
  });

  it("returns 404 for unknown health platforms", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "GET",
      url: "/platforms/unknown/health",
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("POST /platforms/:id/config/reveal", () => {
  it("returns a protected raw value only for the requested secret entry", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/platforms/test/config/reveal",
      payload: {
        key: "service.apiKey",
        originFile: "/tmp/settings.json",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.json()).toEqual({
      key: "service.apiKey",
      originFile: "/tmp/settings.json",
      valueRaw: "secret-api-key",
    });
  });

  it("rejects invalid reveal requests", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/platforms/test/config/reveal",
      payload: {
        key: "service.apiKey",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("does not reveal non-secret config entries", async () => {
    const app = buildDetailsTestApp();
    const response = await app.inject({
      method: "POST",
      url: "/platforms/test/config/reveal",
      payload: {
        key: "plain.setting",
        originFile: "/tmp/settings.json",
      },
    });

    expect(response.statusCode).toBe(400);
  });
});
