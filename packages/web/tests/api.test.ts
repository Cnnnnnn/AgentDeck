import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResourceGraph } from "@ai-platform-manager/core";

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
