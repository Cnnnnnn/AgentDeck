import type { ConfigEntry } from "@ai-platform-manager/core";
import { maskSecret } from "@ai-platform-manager/core";

interface FlattenConfigEntriesOptions {
  originFile: string;
  valueSource: string;
  formatSegment?: (segment: string) => string;
}

type ScalarValue = boolean | null | number | string;

export function flattenConfigEntries(
  value: unknown,
  options: FlattenConfigEntriesOptions,
): ConfigEntry[] {
  const entries: ConfigEntry[] = [];
  visitValue(value, [], options, entries);
  return entries;
}

function visitValue(
  value: unknown,
  pathSegments: string[],
  options: FlattenConfigEntriesOptions,
  entries: ConfigEntry[],
): void {
  if (isScalarValue(value)) {
    entries.push(
      buildConfigEntry(joinPath(pathSegments, options.formatSegment), value, options),
    );
    return;
  }

  if (Array.isArray(value)) {
    if (value.every(isScalarValue)) {
      entries.push(
        buildConfigEntry(
          joinPath(pathSegments, options.formatSegment),
          JSON.stringify(value),
          options,
        ),
      );
      return;
    }

    value.forEach((item, index) => {
      visitValue(item, [...pathSegments, `[${index}]`], options, entries);
    });
    return;
  }

  if (!isPlainObject(value)) {
    return;
  }

  Object.entries(value).forEach(([key, nestedValue]) => {
    visitValue(nestedValue, [...pathSegments, key], options, entries);
  });
}

function buildConfigEntry(
  key: string,
  value: ScalarValue | string,
  options: FlattenConfigEntriesOptions,
): ConfigEntry {
  const valueRaw = typeof value === "string" ? value : String(value);
  const maskedPreview = maskSecret(key, valueRaw);
  const isSecret = maskedPreview !== valueRaw;

  return {
    key,
    valuePreview: maskedPreview,
    valueRaw: isSecret ? valueRaw : undefined,
    valueSource: options.valueSource,
    isSecret,
    secretType: isSecret ? "masked" : undefined,
    originFile: options.originFile,
  };
}

function joinPath(
  pathSegments: string[],
  formatSegment?: (segment: string) => string,
): string {
  return pathSegments.reduce((currentPath, segment) => {
    if (segment.startsWith("[")) {
      return `${currentPath}${segment}`;
    }

    const formattedSegment = formatSegment ? formatSegment(segment) : segment;

    if (!currentPath) {
      return formattedSegment;
    }

    return `${currentPath}.${formattedSegment}`;
  }, "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScalarValue(value: unknown): value is ScalarValue {
  return (
    typeof value === "boolean" ||
    typeof value === "number" ||
    typeof value === "string" ||
    value === null
  );
}
