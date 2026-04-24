import { invoke } from "@tauri-apps/api/core";
import type {
  ApplyPlan,
  ApplyResult,
  BuildApplyPlanInput,
  ConfigEntry,
  ExtensionItem,
  ExtensionKind,
  MigrationPlan,
  MigrationRequest,
  MigrationResult,
  Platform,
  PlatformResourceStats,
} from "@ai-platform-manager/core";

const API_BASE = import.meta.env.VITE_API_BASE ?? "/api";

interface ErrorResponseBody {
  message?: unknown;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: unknown;
}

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

async function postJson<TRequest, TResponse>(
  path: string,
  body: TRequest,
): Promise<TResponse> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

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

export async function getResourceStats(id: string) {
  return invokeOrGetJson<PlatformResourceStats>(
    "get_resource_stats",
    {
      platform: id,
    },
    `/platforms/${id}/stats`,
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
