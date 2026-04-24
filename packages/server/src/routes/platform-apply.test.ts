import Fastify from "fastify";
import { describe, expect, it } from "vitest";

import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  Platform,
  PlatformAdapter,
} from "@ai-platform-manager/core";
import { PlatformManager } from "@ai-platform-manager/core";

import { registerPlatformApplyRoutes } from "./platform-apply.js";

class TestApplyAdapter implements PlatformAdapter {
  readonly id = "cursor";
  readonly buildApplyPlanCalls: BuildApplyPlanInput[] = [];
  readonly applyCalls: ApplyPlan[] = [];

  async detect(): Promise<Platform> {
    return {
      id: this.id,
      name: "Cursor",
      status: "installed",
      installEvidence: ["test"],
      configLocations: [],
      supportedCapabilities: ["skills", "mcps", "config", "apply"],
    };
  }

  getOverview(): Promise<Platform> {
    return this.detect();
  }

  async listItems(_kind: ExtensionKind): Promise<ExtensionItem[]> {
    return [];
  }

  async getConfig(): Promise<ConfigEntry[]> {
    return [];
  }

  async getResourceStats() {
    return {
      skills: { enabled: 0, discoverable: 0 },
      mcps: { enabled: 0, discoverable: 0 },
      plugins: { enabled: 0, discoverable: 0 },
    };
  }

  async buildApplyPlan(input: BuildApplyPlanInput): Promise<ApplyPlan> {
    this.buildApplyPlanCalls.push(input);

    return {
      targetPlatform: this.id,
      operationType: input.kind === "skill" ? "install_skill" : "install_mcp",
      filesToCreate: [`/tmp/${input.itemName}.json`],
      filesToModify: [],
      envToAdd: [],
      conflicts: [],
      warnings: [],
    };
  }

  async apply(plan: ApplyPlan): Promise<ApplyResult> {
    this.applyCalls.push(plan);

    return {
      success: true,
      summary: `applied ${plan.operationType}`,
      changedFiles: [...plan.filesToCreate],
    };
  }

  async buildMigrationPlan() {
    return {
      sourcePlatform: "codex",
      targetPlatform: this.id,
      kind: "skill" as const,
      itemId: "demo-skill",
      itemName: "demo-skill",
      operationType: "migrate_skill" as const,
      filesToCreate: ["/tmp/demo-skill"],
      filesToModify: [],
      conflicts: [],
      warnings: [],
    };
  }

  async migrate() {
    return {
      success: true,
      summary: "migrated",
      changedFiles: ["/tmp/demo-skill"],
    };
  }
}

function buildApplyTestApp() {
  const adapter = new TestApplyAdapter();
  const app = Fastify();
  registerPlatformApplyRoutes(app, new PlatformManager([adapter]));
  return { app, adapter };
}

describe("POST /platforms/:id/apply-plan", () => {
  it("returns a plan for a valid platform and request body", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply-plan",
      payload: {
        itemName: "cursor-safe-preview",
        kind: "skill",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      targetPlatform: "cursor",
      operationType: "install_skill",
      filesToCreate: ["/tmp/cursor-safe-preview.json"],
      filesToModify: [],
      envToAdd: [],
      conflicts: [],
      warnings: [],
    });
  });

  it("returns 400 when the request body is invalid", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply-plan",
      payload: {
        itemName: "",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 404 for an unknown platform", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/unknown/apply-plan",
      payload: {
        itemName: "cursor-safe-preview",
        kind: "skill",
      },
    });

    expect(response.statusCode).toBe(404);
  });
});

describe("POST /platforms/:id/apply", () => {
  it("rebuilds and applies a canonical plan from a minimal request body", async () => {
    const { app, adapter } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      payload: {
        itemName: "cursor-safe-preview",
        kind: "skill",
      },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      success: true,
      summary: "applied install_skill",
      changedFiles: ["/tmp/cursor-safe-preview.json"],
    });
    expect(adapter.buildApplyPlanCalls).toEqual([
      {
        itemName: "cursor-safe-preview",
        kind: "skill",
      },
    ]);
    expect(adapter.applyCalls).toEqual([
      {
        targetPlatform: "cursor",
        operationType: "install_skill",
        filesToCreate: ["/tmp/cursor-safe-preview.json"],
        filesToModify: [],
        envToAdd: [],
        conflicts: [],
        warnings: [],
      },
    ]);
  });

  it("ignores client-authored plan fields and applies the rebuilt server plan", async () => {
    const { app, adapter } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      payload: {
        itemName: "cursor-safe-preview",
        kind: "skill",
        targetPlatform: "codex",
        operationType: "install_mcp",
        filesToCreate: ["/tmp/evil.json"],
        filesToModify: ["/tmp/other.json"],
        envToAdd: ["SHOULD_NOT_APPLY=1"],
        conflicts: ["spoofed conflict"],
        warnings: ["spoofed warning"],
      },
    });

    expect(response.statusCode).toBe(200);
    expect(adapter.applyCalls).toEqual([
      {
        targetPlatform: "cursor",
        operationType: "install_skill",
        filesToCreate: ["/tmp/cursor-safe-preview.json"],
        filesToModify: [],
        envToAdd: [],
        conflicts: [],
        warnings: [],
      },
    ]);
  });

  it("returns 400 when the apply request body is invalid", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      payload: {
        targetPlatform: "cursor",
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 400 when the client sends only a full apply plan body", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/cursor/apply",
      payload: {
        targetPlatform: "cursor",
        operationType: "install_skill",
        filesToCreate: [],
        filesToModify: [],
        envToAdd: [],
        conflicts: [],
        warnings: [],
      },
    });

    expect(response.statusCode).toBe(400);
  });

  it("returns 404 for an unknown platform", async () => {
    const { app } = buildApplyTestApp();

    const response = await app.inject({
      method: "POST",
      url: "/platforms/unknown/apply",
      payload: {
        itemName: "cursor-safe-preview",
        kind: "skill",
      },
    });

    expect(response.statusCode).toBe(404);
  });
});
