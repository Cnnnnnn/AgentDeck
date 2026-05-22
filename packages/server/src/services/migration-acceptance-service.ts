import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { delimiter, isAbsolute, join } from "node:path";

import type {
  AcceptanceCheck,
  AcceptanceReport,
  ChangeRecord,
  ChangeResource,
  ConfigEntry,
  ExtensionItem,
  PlatformDetailSnapshot,
  PlatformManager,
} from "@ai-platform-manager/core";
import { buildAcceptanceReport } from "@ai-platform-manager/core";

type CommandResolver = (command: string) => Promise<boolean>;

interface MigrationAcceptanceServiceOptions {
  platformManager: PlatformManager;
  commandResolver?: CommandResolver;
}

type ConfigLookup = Map<string, ConfigEntry[]>;

const CONFIG_PROTOCOLS = new Set(["http:", "https:"]);

export class MigrationAcceptanceService {
  private readonly platformManager: PlatformManager;
  private readonly commandResolver: CommandResolver;

  constructor(options: MigrationAcceptanceServiceOptions) {
    this.platformManager = options.platformManager;
    this.commandResolver = options.commandResolver ?? resolveCommandOnHostPath;
  }

  async runAcceptance(record: ChangeRecord): Promise<AcceptanceReport> {
    const snapshot = await this.platformManager.getPlatformSnapshot(
      record.targetPlatform,
    );
    const checks: AcceptanceCheck[] = [];

    for (const resource of record.resources) {
      const item = findResource(snapshot, resource);

      checks.push(createTargetResourceCheck(resource, item));

      if (!item) {
        continue;
      }

      checks.push(createRequiredConfigCheck(snapshot, item));

      if (resource.kind !== "mcp") {
        continue;
      }

      checks.push(createMcpConfigParseableCheck(item));
      checks.push(
        await createMcpLightweightStartableCheck(
          snapshot,
          item,
          this.commandResolver,
        ),
      );
    }

    return buildAcceptanceReport(checks);
  }
}

function findResource(
  snapshot: PlatformDetailSnapshot,
  resource: ChangeResource,
): ExtensionItem | undefined {
  const items = resource.kind === "mcp" ? snapshot.mcps : snapshot.skills;

  return items.find((item) =>
    item.id === resource.id
    || (resource.name !== undefined && item.name === resource.name),
  );
}

function createTargetResourceCheck(
  resource: ChangeResource,
  item: ExtensionItem | undefined,
): AcceptanceCheck {
  if (item) {
    return {
      id: checkId("target_resource_detected", resource),
      kind: "target_resource_detected",
      status: "passed",
      title: `${resource.kind.toUpperCase()} detected in target platform`,
      description: `${item.name} is present in the target snapshot.`,
      evidence: [
        `${item.kind}:${item.id} (${item.name}) found at ${item.location}`,
      ],
      remediation: [
        {
          type: "open_target_resource",
          label: `Open ${item.name}`,
          resourceId: item.id,
        },
      ],
    };
  }

  return {
    id: checkId("target_resource_detected", resource),
    kind: "target_resource_detected",
    status: "failed",
    title: `${resource.kind.toUpperCase()} missing from target platform`,
    description: `No target ${resource.kind} matched ${formatResource(resource)} by id or name.`,
    evidence: [`${formatResource(resource)} not found in target snapshot`],
    remediation: [
      {
        type: "rerun_acceptance",
        label: "Re-scan target platform",
      },
    ],
  };
}

function createRequiredConfigCheck(
  snapshot: PlatformDetailSnapshot,
  item: ExtensionItem,
): AcceptanceCheck {
  const requiredKeys = getRequiredConfigKeys(item);
  const configLookup = buildConfigLookup(snapshot.config);
  const missingKeys: string[] = [];
  const foundEvidence: string[] = [];

  for (const key of requiredKeys) {
    const matches = findMatchingConfigEntries(configLookup, key);

    if (matches.length === 0) {
      missingKeys.push(key);
      continue;
    }

    foundEvidence.push(
      ...matches.map((entry) => `${entry.key} found in ${entry.originFile}`),
    );
  }

  if (missingKeys.length > 0) {
    return {
      id: checkId("required_config_satisfied", item),
      kind: "required_config_satisfied",
      status: "warning",
      title: `Missing config for ${item.name}`,
      description: `${item.name} is present, but some required or hinted config keys were not found.`,
      evidence: missingKeys.map((key) => `${key} missing from target config`),
      remediation: missingKeys.map((key) => ({
        type: "copy_env_snippet",
        label: `Add ${key} to config`,
        configKey: key,
        snippet: `${key}=`,
      })),
    };
  }

  return {
    id: checkId("required_config_satisfied", item),
    kind: "required_config_satisfied",
    status: "passed",
    title: `Required config satisfied for ${item.name}`,
    description: `${item.name} has all required and hinted config keys available in the target snapshot.`,
    evidence:
      foundEvidence.length > 0
        ? unique(foundEvidence)
        : ["No required or hinted config keys declared"],
    remediation: [],
  };
}

function createMcpConfigParseableCheck(item: ExtensionItem): AcceptanceCheck {
  const hasConfigPointer = Boolean(item.rawConfigRef || item.location);
  const evidence = item.rawConfigRef
    ? [`rawConfigRef ${item.rawConfigRef}`]
    : item.location
      ? [`location ${item.location}`]
      : ["No rawConfigRef or location available"];

  return {
    id: checkId("mcp_config_parseable", item),
    kind: "mcp_config_parseable",
    status: hasConfigPointer ? "passed" : "failed",
    title: hasConfigPointer
      ? `MCP config pointer found for ${item.name}`
      : `MCP config pointer missing for ${item.name}`,
    description: hasConfigPointer
      ? `${item.name} exposes a config reference or location for post-migration inspection.`
      : `${item.name} does not expose a config reference or location in the target snapshot.`,
    evidence,
    remediation: hasConfigPointer
      ? []
      : [
        {
          type: "open_target_resource",
          label: `Inspect ${item.name}`,
          resourceId: item.id,
        },
      ],
  };
}

async function createMcpLightweightStartableCheck(
  snapshot: PlatformDetailSnapshot,
  item: ExtensionItem,
  commandResolver: CommandResolver,
): Promise<AcceptanceCheck> {
  const rawConfigRef = item.rawConfigRef ?? `mcpServers.${item.id}`;
  const urlEntry = findConfigEntry(snapshot.config, `${rawConfigRef}.url`);
  const commandEntry = findConfigEntry(snapshot.config, `${rawConfigRef}.command`);

  if (urlEntry) {
    return createMcpUrlCheck(item, urlEntry);
  }

  if (commandEntry) {
    return createMcpCommandCheck(item, commandEntry, commandResolver);
  }

  return {
    id: checkId("mcp_lightweight_startable", item),
    kind: "mcp_lightweight_startable",
    status: "skipped",
    title: `No lightweight start config visible for ${item.name}`,
    description: `${item.name} did not expose ${rawConfigRef}.url or ${rawConfigRef}.command in the target snapshot.`,
    evidence: [
      `${rawConfigRef}.url not found in target config`,
      `${rawConfigRef}.command not found in target config`,
    ],
    remediation: [
      {
        type: "open_config",
        label: "Review MCP config",
        configKey: rawConfigRef,
      },
    ],
  };
}

function createMcpUrlCheck(
  item: ExtensionItem,
  entry: ConfigEntry,
): AcceptanceCheck {
  const base = {
    id: checkId("mcp_lightweight_startable", item),
    kind: "mcp_lightweight_startable" as const,
    title: `MCP URL visible for ${item.name}`,
  };

  try {
    const url = new URL(entry.valuePreview);

    if (CONFIG_PROTOCOLS.has(url.protocol)) {
      return {
        ...base,
        status: "passed",
        description: `${item.name} exposes an HTTP(S) URL in target config. The endpoint was parsed only, not fetched.`,
        evidence: [`${entry.key} in ${entry.originFile} uses ${url.protocol}`],
        remediation: [],
      };
    }

    return {
      ...base,
      status: "warning",
      description: `${item.name} exposes a URL, but its protocol is not HTTP(S).`,
      evidence: [
        `${entry.key} in ${entry.originFile} uses unsupported protocol ${url.protocol}`,
      ],
      remediation: [
        {
          type: "open_config",
          label: "Review MCP URL config",
          configKey: entry.key,
        },
      ],
    };
  } catch {
    return {
      ...base,
      status: "warning",
      description: `${item.name} exposes a URL config entry, but it could not be parsed.`,
      evidence: [`${entry.key} in ${entry.originFile} is not a parseable URL`],
      remediation: [
        {
          type: "open_config",
          label: "Review MCP URL config",
          configKey: entry.key,
        },
      ],
    };
  }
}

async function createMcpCommandCheck(
  item: ExtensionItem,
  entry: ConfigEntry,
  commandResolver: CommandResolver,
): Promise<AcceptanceCheck> {
  const command = entry.valuePreview.trim();
  const commandFound = command.length > 0
    ? await commandResolver(command)
    : false;

  if (commandFound) {
    return {
      id: checkId("mcp_lightweight_startable", item),
      kind: "mcp_lightweight_startable",
      status: "passed",
      title: `MCP command visible for ${item.name}`,
      description: `${item.name} exposes a command that is resolvable without starting the MCP process.`,
      evidence: [
        `${entry.key} in ${entry.originFile} resolves through the configured command resolver`,
      ],
      remediation: [],
    };
  }

  return {
    id: checkId("mcp_lightweight_startable", item),
    kind: "mcp_lightweight_startable",
    status: "warning",
    title: `MCP command not resolvable for ${item.name}`,
    description: `${item.name} exposes a command, but it was not found as an absolute path or on PATH.`,
    evidence: [`${entry.key} in ${entry.originFile} is not resolvable`],
    remediation: [
      {
        type: "open_config",
        label: "Review MCP command config",
        configKey: entry.key,
      },
    ],
  };
}

function getRequiredConfigKeys(item: ExtensionItem): string[] {
  const manualRequirements = (item.configRequirements ?? [])
    .filter((requirement) => requirement.category === "manual_required")
    .map((requirement) => requirement.key);

  return unique([...manualRequirements, ...(item.configHints ?? [])])
    .map((key) => key.trim())
    .filter((key) => key.length > 0);
}

function buildConfigLookup(config: ConfigEntry[]): ConfigLookup {
  const lookup: ConfigLookup = new Map();

  for (const entry of config) {
    const normalizedKey = normalizeConfigKey(entry.key);
    const entries = lookup.get(normalizedKey) ?? [];
    entries.push(entry);
    lookup.set(normalizedKey, entries);
  }

  return lookup;
}

function findMatchingConfigEntries(
  lookup: ConfigLookup,
  key: string,
): ConfigEntry[] {
  const normalizedKey = normalizeConfigKey(key);
  const matches: ConfigEntry[] = [];

  // Plan-required: actual platform config keys may wrap required keys with
  // cross-platform prefixes, suffixes, or nesting.
  for (const [candidateKey, entries] of lookup) {
    if (
      candidateKey === normalizedKey
      || candidateKey.endsWith(normalizedKey)
      || candidateKey.includes(normalizedKey)
    ) {
      matches.push(...entries);
    }
  }

  return matches;
}

function findConfigEntry(
  config: ConfigEntry[],
  key: string,
): ConfigEntry | undefined {
  return config.find((entry) => entry.key === key);
}

async function resolveCommandOnHostPath(command: string): Promise<boolean> {
  if (!command) {
    return false;
  }

  if (isAbsolute(command)) {
    return canAccess(command);
  }

  const pathDirs = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((value) => value.length > 0);

  for (const pathDir of pathDirs) {
    if (await canAccess(join(pathDir, command))) {
      return true;
    }
  }

  return false;
}

async function canAccess(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function checkId(
  kind: AcceptanceCheck["kind"],
  resource: Pick<ExtensionItem, "id" | "kind"> | ChangeResource,
) {
  return `${kind}:${resource.kind}:${resource.id}`;
}

function formatResource(resource: ChangeResource) {
  return resource.name
    ? `${resource.kind}:${resource.id} (${resource.name})`
    : `${resource.kind}:${resource.id}`;
}

function normalizeConfigKey(value: string) {
  return value.replace(/[^a-zA-Z0-9]+/g, "").toLowerCase();
}

function unique(values: string[]) {
  return [...new Set(values)];
}
