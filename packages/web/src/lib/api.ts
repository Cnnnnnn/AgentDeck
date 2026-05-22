import { invoke } from "@tauri-apps/api/core";
import type {
  AcceptanceReport,
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  ChangeRecord,
  ConfigEntry,
  ConfigRevealRequest,
  ConfigRevealResult,
  ExtensionItem,
  ExtensionKind,
  GovernedMigrationApplyRequest,
  GovernedMigrationApplyResult,
  HealthReport,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  Platform,
  PlatformDetailSnapshot,
  ResourceGraph,
  PlatformResourceStats,
} from "@ai-platform-manager/core";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";
const DEFAULT_SESSION_HEADER_NAME = "x-agentdeck-session";

interface ErrorResponseBody {
  message?: unknown;
}

interface SessionResponseBody {
  token?: unknown;
  headerName?: unknown;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: unknown;
}

let sessionPromise: Promise<{ token: string; headerName: string }> | null = null;

function isTauriRuntime() {
  if (typeof window === "undefined") {
    return false;
  }

  return "__TAURI_INTERNALS__" in (window as TauriWindow);
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`);

  return handleJsonResponse<T>(response);
}

async function getSession() {
  if (!sessionPromise) {
    sessionPromise = fetch(`${API_BASE}/session`, {
      cache: "no-store",
    })
      .then((response) => handleJsonResponse<SessionResponseBody>(response))
      .then((body) => {
        if (typeof body.token !== "string" || body.token.length === 0) {
          throw new Error("AgentDeck session token is missing.");
        }

        return {
          token: body.token,
          headerName:
            typeof body.headerName === "string" && body.headerName.length > 0
              ? body.headerName
              : DEFAULT_SESSION_HEADER_NAME,
        };
      })
      .catch((error) => {
        sessionPromise = null;
        throw error;
      });
  }

  return sessionPromise;
}

async function postJson<TRequest, TResponse>(
  path: string,
  body: TRequest,
): Promise<TResponse> {
  const sendRequest = async () => {
    const session = await getSession();

    return fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [session.headerName]: session.token,
      },
      body: JSON.stringify(body),
    });
  };

  let response = await sendRequest();

  if (response.status === 403) {
    sessionPromise = null;
    response = await sendRequest();
  }

  return handleJsonResponse<TResponse>(response);
}

async function handleJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let message = `Request failed: ${response.status}`;

    try {
      const body = (await response.json()) as ErrorResponseBody;

      if (typeof body.message === "string" && body.message.length > 0) {
        message = body.message;
      }
    } catch {
      // Fall back to the status-based message when no JSON body is available.
    }

    throw new Error(message);
  }

  return response.json() as Promise<T>;
}

async function invokeOrGetJson<T>(
  tauriCommand: string,
  tauriArgs: Record<string, unknown> | undefined,
  httpPath: string,
) {
  if (isTauriRuntime()) {
    return invoke<T>(tauriCommand, tauriArgs);
  }

  return getJson<T>(httpPath);
}

export async function getPlatforms() {
  return invokeOrGetJson<Platform[]>("get_platforms", undefined, "/platforms");
}

export async function getItems(id: string, kind: ExtensionKind) {
  return invokeOrGetJson<ExtensionItem[]>(
    "get_items",
    {
      platform: id,
      kind,
    },
    `/platforms/${id}/items?kind=${encodeURIComponent(kind)}`,
  );
}

export async function getConfig(id: string) {
  return invokeOrGetJson<ConfigEntry[]>(
    "get_config",
    {
      platform: id,
    },
    `/platforms/${id}/config`,
  );
}

export async function revealConfigValue(id: string, input: ConfigRevealRequest) {
  if (isTauriRuntime()) {
    return invoke<ConfigRevealResult>("reveal_config", {
      platform: id,
      key: input.key,
      originFile: input.originFile,
    });
  }

  return postJson<ConfigRevealRequest, ConfigRevealResult>(
    `/platforms/${id}/config/reveal`,
    input,
  );
}

export async function getResourceStats(id: string) {
  return invokeOrGetJson<PlatformResourceStats>(
    "get_resource_stats",
    {
      platform: id,
    },
    `/platforms/${id}/stats`,
  );
}

export async function getPlatformSnapshot(id: string) {
  return invokeOrGetJson<PlatformDetailSnapshot>(
    "get_platform_snapshot",
    {
      platform: id,
    },
    `/platforms/${id}/snapshot`,
  );
}

export async function getPlatformHealth(id: string) {
  return invokeOrGetJson<HealthReport>(
    "get_platform_health",
    { platform: id },
    `/platforms/${id}/health`,
  );
}

export async function getResourceGraph(id: string) {
  return invokeOrGetJson<ResourceGraph>(
    "get_resource_graph",
    {
      platformId: id,
    },
    `/platforms/${id}/graph`,
  );
}

export async function buildApplyPlan(id: string, input: BuildApplyPlanInput) {
  return postJson<BuildApplyPlanInput, ApplyPlan>(`/platforms/${id}/apply-plan`, input);
}

export async function applyPlan(id: string, input: BuildApplyPlanInput) {
  return postJson<BuildApplyPlanInput, ApplyResult>(`/platforms/${id}/apply`, input);
}

export async function buildMigrationPlan(input: MigrationRequest) {
  if (isTauriRuntime()) {
    return invoke<MigrationPlan>("migration_plan", {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: input.targetPlatform,
      kind: input.kind,
      itemId: input.itemId,
    });
  }

  return postJson<MigrationRequest, MigrationPlan>("/migrations/plan", input);
}

export async function applyMigration(input: MigrationRequest) {
  if (isTauriRuntime()) {
    return invoke<MigrationResult>("migration_apply", {
      sourcePlatform: input.sourcePlatform,
      targetPlatform: input.targetPlatform,
      kind: input.kind,
      itemId: input.itemId,
    });
  }

  return postJson<MigrationRequest, MigrationResult>("/migrations/apply", input);
}

function assertChangeCenterHttpRuntime() {
  if (isTauriRuntime()) {
    throw new Error("配置变更中心 V1 暂不支持 Tauri 直连模式。");
  }
}

export async function listChanges(limit = 20) {
  assertChangeCenterHttpRuntime();
  return getJson<ChangeRecord[]>(`/changes?limit=${encodeURIComponent(String(limit))}`);
}

export async function getChange(id: string) {
  assertChangeCenterHttpRuntime();
  return getJson<ChangeRecord>(`/changes/${encodeURIComponent(id)}`);
}

export async function getChangeAcceptance(id: string) {
  assertChangeCenterHttpRuntime();
  return getJson<AcceptanceReport>(`/changes/${encodeURIComponent(id)}/acceptance`);
}

export async function runChangeAcceptance(id: string) {
  assertChangeCenterHttpRuntime();
  return postJson<Record<string, never>, AcceptanceReport>(
    `/changes/${encodeURIComponent(id)}/acceptance/run`,
    {},
  );
}

export async function applyGovernedMigration(input: GovernedMigrationApplyRequest) {
  assertChangeCenterHttpRuntime();
  return postJson<GovernedMigrationApplyRequest, GovernedMigrationApplyResult>(
    "/changes/migrations/apply",
    input,
  );
}

export async function rollbackChange(id: string) {
  assertChangeCenterHttpRuntime();
  return postJson<Record<string, never>, ChangeRecord>(
    `/changes/${encodeURIComponent(id)}/rollback`,
    {},
  );
}
