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

  async listItems(_kind: ExtensionKind): Promise<ExtensionItem[]> {
    return [];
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
