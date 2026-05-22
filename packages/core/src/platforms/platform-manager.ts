import type { PlatformAdapter } from "../contracts/platform-adapter.js";
import { buildResourceGraph } from "../graph/resource-graph-builder.js";
import { buildHealthReport } from "../health/health-report-builder.js";
import type {
  ExtensionItem,
  ExtensionKind,
  HealthReport,
  MigrationRequest,
  PlatformDetailSnapshot,
  ResourceGraph,
} from "../types.js";

export class PlatformManager {
  constructor(private readonly adapters: PlatformAdapter[]) {}

  async listPlatforms() {
    return Promise.all(this.adapters.map((adapter) => adapter.detect()));
  }

  getAdapter(id: string) {
    const adapter = this.adapters.find((item) => item.id === id);

    if (!adapter) {
      throw new Error(`Unknown platform: ${id}`);
    }

    return adapter;
  }

  async listItems(id: string, kind: ExtensionKind) {
    return this.getAdapter(id).listItems(kind);
  }

  async getConfig(id: string) {
    return this.getAdapter(id).getConfig();
  }

  async getResourceStats(id: string) {
    return this.getAdapter(id).getResourceStats();
  }

  async getPlatformSnapshot(id: string): Promise<PlatformDetailSnapshot> {
    const adapter = this.getAdapter(id);
    const generatedAt = new Date().toISOString();
    const [platform, skills, mcps, plugins, config, stats] = await Promise.all([
      adapter.detect(),
      adapter.listItems("skill"),
      adapter.listItems("mcp"),
      adapter.listItems("plugin"),
      adapter.getConfig(),
      adapter.getResourceStats(),
    ]);

    return {
      platform,
      skills,
      mcps,
      plugins,
      config,
      stats,
      generatedAt,
    };
  }

  async getResourceGraph(id: string): Promise<ResourceGraph> {
    const adapter = this.getAdapter(id);
    const generatedAt = new Date().toISOString();
    const [platform, skills, mcps, plugins, config] = await Promise.all([
      adapter.detect(),
      adapter.listItems("skill"),
      adapter.listItems("mcp"),
      adapter.listItems("plugin"),
      adapter.getConfig(),
    ]);

    return buildResourceGraph({
      platform,
      skills,
      mcps,
      plugins,
      config,
      generatedAt,
    });
  }

  async getPlatformHealth(id: string): Promise<HealthReport> {
    const [snapshot, graph] = await Promise.all([
      this.getPlatformSnapshot(id),
      this.getResourceGraph(id),
    ]);

    return buildHealthReport({
      snapshot,
      graph,
    });
  }

  async buildMigrationPlan(request: MigrationRequest) {
    const { sourceAdapter, targetAdapter, item } = await this.resolveMigration(request);

    return targetAdapter.buildMigrationPlan({
      sourcePlatform: sourceAdapter.id,
      item,
    });
  }

  async migrate(request: MigrationRequest) {
    const { sourceAdapter, targetAdapter, item } = await this.resolveMigration(request);

    return targetAdapter.migrate({
      sourcePlatform: sourceAdapter.id,
      item,
    });
  }

  private async resolveMigration(request: MigrationRequest): Promise<{
    sourceAdapter: PlatformAdapter;
    targetAdapter: PlatformAdapter;
    item: ExtensionItem;
  }> {
    const sourceAdapter = this.getAdapter(request.sourcePlatform);
    const targetAdapter = this.getAdapter(request.targetPlatform);
    const sourceItems = await sourceAdapter.listItems(request.kind);
    const item = sourceItems.find(
      (candidate) => candidate.id === request.itemId || candidate.name === request.itemId,
    );

    if (!item) {
      throw new Error(
        `Unknown ${request.kind} '${request.itemId}' on platform: ${request.sourcePlatform}`,
      );
    }

    return {
      sourceAdapter,
      targetAdapter,
      item,
    };
  }
}
