import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AcceptanceReport,
  ChangeRecord,
  GovernedMigrationApplyResult,
  ResourceGraph,
} from "@ai-platform-manager/core";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

const RESOURCE_GRAPH_FIXTURE: ResourceGraph = {
  platformId: "cursor",
  generatedAt: "2026-04-24T10:00:00.000Z",
  nodes: [],
  edges: [],
  warnings: [],
  stats: {
    platformCount: 1,
    pluginCount: 0,
    mcpCount: 0,
    skillCount: 0,
    configCount: 0,
    secretCount: 0,
    totalNodeCount: 0,
    totalEdgeCount: 0,
    totalWarningCount: 0,
    duplicateNodeCount: 0,
    duplicateEdgeCount: 0,
    duplicateGroupCount: 0,
    unresolvedSkillCount: 0,
    lowConfidenceEdgeCount: 0,
  },
};

const CHANGE_FIXTURE: ChangeRecord = {
  id: "chg_test",
  type: "migration",
  status: "completed",
  createdAt: "2026-05-22T10:00:00.000Z",
  completedAt: "2026-05-22T10:01:00.000Z",
  sourcePlatform: "cursor",
  targetPlatform: "codex",
  resources: [{ kind: "skill", id: "demo-skill", name: "demo-skill" }],
  plannedFiles: { create: [], modify: ["/tmp/codex/settings.json"] },
  changedFiles: ["/tmp/codex/settings.json"],
  backupFiles: [
    {
      originalPath: "/tmp/codex/settings.json",
      backupPath: "/tmp/.agentdeck/backups/chg_test/settings.json",
      existedBefore: true,
    },
  ],
};

const ACCEPTANCE_REPORT_FIXTURE: AcceptanceReport = {
  status: "passed",
  generatedAt: "2026-05-22T10:02:00.000Z",
  summary: {
    passed: 1,
    warning: 0,
    failed: 0,
    skipped: 0,
    total: 1,
  },
  checks: [
    {
      id: "target-resource:demo-skill",
      kind: "target_resource_detected",
      status: "passed",
      title: "Target resource detected",
      description: "The migrated skill is present on the target platform.",
      evidence: ["/tmp/codex/skills/demo-skill/SKILL.md"],
      remediation: [],
    },
  ],
};

const GOVERNED_MIGRATION_RESULT_FIXTURE: GovernedMigrationApplyResult = {
  change: CHANGE_FIXTURE,
  results: [
    {
      success: true,
      summary: "migrated demo-skill",
      changedFiles: ["/tmp/codex/settings.json"],
    },
  ],
};

describe("getResourceGraph", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests the graph route over HTTP outside Tauri", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => RESOURCE_GRAPH_FIXTURE,
    });

    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    const result = await api.getResourceGraph("cursor");

    expect(fetchMock).toHaveBeenCalledWith("/api/platforms/cursor/graph");
    expect(invokeMock).not.toHaveBeenCalled();
    expect(result).toEqual(RESOURCE_GRAPH_FIXTURE);
  });

  it("invokes the Tauri resource graph command inside Tauri", async () => {
    vi.stubGlobal("window", {
      __TAURI_INTERNALS__: {},
    });
    invokeMock.mockResolvedValue(RESOURCE_GRAPH_FIXTURE);

    const api = await import("../src/lib/api.js");
    const result = await api.getResourceGraph("cursor");

    expect(invokeMock).toHaveBeenCalledWith("get_resource_graph", {
      platformId: "cursor",
    });
    expect(result).toEqual(RESOURCE_GRAPH_FIXTURE);
  });
});

describe("change APIs", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists changes over HTTP", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [CHANGE_FIXTURE],
    });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.listChanges(10)).resolves.toEqual([CHANGE_FIXTURE]);
    expect(fetchMock).toHaveBeenCalledWith("/api/changes?limit=10");
  });

  it("gets change acceptance reports over HTTP", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ACCEPTANCE_REPORT_FIXTURE,
    });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.getChangeAcceptance("chg_test")).resolves.toEqual(
      ACCEPTANCE_REPORT_FIXTURE,
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/changes/chg_test/acceptance");
  });

  it("applies governed migrations with a session token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "session-token", headerName: "x-agentdeck-session" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => GOVERNED_MIGRATION_RESULT_FIXTURE,
      });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    const request = {
      requests: [
        {
          sourcePlatform: "cursor",
          targetPlatform: "codex",
          kind: "skill" as const,
          itemId: "demo-skill",
        },
      ],
    };
    await expect(api.applyGovernedMigration(request)).resolves.toEqual(
      GOVERNED_MIGRATION_RESULT_FIXTURE,
    );
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/changes/migrations/apply",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-agentdeck-session": "session-token",
        }),
        body: JSON.stringify(request),
      }),
    );
  });

  it("runs change acceptance with a session token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "session-token", headerName: "x-agentdeck-session" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ACCEPTANCE_REPORT_FIXTURE,
      });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.runChangeAcceptance("chg_test")).resolves.toEqual(
      ACCEPTANCE_REPORT_FIXTURE,
    );
    expect(fetchMock).toHaveBeenNthCalledWith(1, "/api/session", {
      cache: "no-store",
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/changes/chg_test/acceptance/run",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          "x-agentdeck-session": "session-token",
        }),
        body: JSON.stringify({}),
      }),
    );
  });

  it("rolls back changes with a session token", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ token: "session-token", headerName: "x-agentdeck-session" }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ ...CHANGE_FIXTURE, status: "rolled_back" }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const api = await import("../src/lib/api.js");
    await expect(api.rollbackChange("chg_test")).resolves.toMatchObject({
      status: "rolled_back",
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      "/api/changes/chg_test/rollback",
      expect.objectContaining({
        method: "POST",
      }),
    );
  });

  it("fails clearly in Tauri runtime for V1 change APIs", async () => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });

    const api = await import("../src/lib/api.js");
    const errorMessage = "配置变更中心 V1 暂不支持 Tauri 直连模式。";

    await expect(api.listChanges()).rejects.toThrow(
      errorMessage,
    );
    await expect(api.getChangeAcceptance("chg_test")).rejects.toThrow(
      errorMessage,
    );
    await expect(api.runChangeAcceptance("chg_test")).rejects.toThrow(
      errorMessage,
    );
  });
});
