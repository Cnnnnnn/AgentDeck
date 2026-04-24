import type { ConfigEntry, ExtensionItem } from "@ai-platform-manager/core";
import { maskSecret } from "@ai-platform-manager/core";

const ENV_ORIGIN = "process.env";

export interface EnvironmentLookupSource {
  originFile: string;
  valueSource?: string;
  variables: Record<string, string | undefined>;
}

export function collectSkillConfigKeys(skills: ExtensionItem[]): string[] {
  const keys = new Map<string, string>();

  for (const skill of skills) {
    for (const hint of skill.configHints ?? []) {
      addKey(keys, hint);
    }

    for (const requirement of skill.configRequirements ?? []) {
      addKey(keys, requirement.key);
    }
  }

  return [...keys.values()].sort((left, right) => left.localeCompare(right));
}

export function buildEnvironmentConfigEntries(
  keys: Iterable<string>,
  environmentOrSources: NodeJS.ProcessEnv | EnvironmentLookupSource[] = process.env,
): ConfigEntry[] {
  const entries: ConfigEntry[] = [];
  const usedEnvironmentKeys = new Set<string>();
  const sources = normalizeEnvironmentSources(environmentOrSources);

  for (const key of keys) {
    let found = false;

    for (const source of sources) {
      for (const lookupKey of buildLookupCandidates(key)) {
        const rawValue = source.variables[lookupKey];

        if (!hasConfiguredValue(rawValue)) {
          continue;
        }

        const normalizedLookupKey = lookupKey.toUpperCase();
        if (usedEnvironmentKeys.has(normalizedLookupKey)) {
          found = true;
          break;
        }

        usedEnvironmentKeys.add(normalizedLookupKey);
        const valueRaw = rawValue.trim();
        const valuePreview = maskSecret(lookupKey, valueRaw);
        const isSecret = valuePreview !== valueRaw;

        entries.push({
          key: lookupKey,
          valuePreview,
          valueRaw: isSecret ? valueRaw : undefined,
          valueSource: source.valueSource ?? "environment",
          isSecret,
          secretType: isSecret ? "masked" : undefined,
          originFile: source.originFile,
        });
        found = true;
        break;
      }

      if (found) {
        break;
      }
    }
  }

  return entries.sort((left, right) => left.key.localeCompare(right.key));
}

function normalizeEnvironmentSources(
  environmentOrSources: NodeJS.ProcessEnv | EnvironmentLookupSource[],
): EnvironmentLookupSource[] {
  if (Array.isArray(environmentOrSources)) {
    return environmentOrSources;
  }

  return [
    {
      originFile: ENV_ORIGIN,
      valueSource: "environment",
      variables: environmentOrSources,
    },
  ];
}

function addKey(target: Map<string, string>, key: string) {
  const normalized = normalizeLookupKey(key);

  if (!normalized) {
    return;
  }

  if (!target.has(normalized)) {
    target.set(normalized, key.trim());
  }
}

function buildLookupCandidates(key: string): string[] {
  const trimmed = key.trim();
  const normalized = normalizeLookupKey(trimmed);
  const candidates = new Set<string>();

  if (trimmed.length > 0) {
    candidates.add(trimmed);
    candidates.add(trimmed.toUpperCase());
  }

  if (normalized.length > 0) {
    candidates.add(normalized);
    candidates.add(normalized.toUpperCase());
  }

  return [...candidates];
}

function normalizeLookupKey(key: string): string {
  return key
    .trim()
    .replace(/[^A-Za-z0-9]+/gu, "_")
    .replace(/^_+/u, "")
    .replace(/_+$/u, "");
}

function hasConfiguredValue(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
