import { join } from "node:path";

import type { ExtensionItem, SkillConfigRequirement } from "@ai-platform-manager/core";

export interface SkillScannerDeps {
  readDir(pathValue: string): Promise<Array<{ name: string; isDirectory: boolean }>>;
  readFile(pathValue: string): Promise<string | null>;
}

export async function scanSkillItems(
  rootDirectory: string,
  deps: SkillScannerDeps,
): Promise<ExtensionItem[]> {
  const items: ExtensionItem[] = [];
  const queue: Array<{ directory: string; depth: number }> = [{ directory: rootDirectory, depth: 0 }];

  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const current = queue[cursor];

    if (!current || current.depth > 8) {
      continue;
    }

    const entries = await deps.readDir(current.directory);

    for (const entry of [...entries].sort((left, right) => left.name.localeCompare(right.name))) {
      if (!entry.isDirectory) {
        continue;
      }

      const skillDirectory = join(current.directory, entry.name);
      const skillFile = join(skillDirectory, "SKILL.md");
      const skillContent = await deps.readFile(skillFile);

      if (skillContent !== null) {
        const description = extractSkillDescription(skillContent);
        const relativeId = skillDirectory
          .replace(`${rootDirectory}/`, "")
          .replace(/\\/gu, "/");
        const ownerMcp = extractSkillOwnerMcp(skillContent)
          ?? inferOwnerMcpFromSkill({
            id: relativeId,
            name: entry.name,
            location: skillFile,
            description,
          });

        items.push({
          id: relativeId,
          kind: "skill",
          name: entry.name,
          ...(description ? { description } : {}),
          ...(ownerMcp ? { ownerMcp } : {}),
          source: "filesystem",
          location: skillFile,
          enabled: true,
          configHints: extractManualConfigHints(skillContent),
          configRequirements: extractSkillConfigRequirements(skillContent),
        });
      }

      if (current.depth < 8) {
        queue.push({ directory: skillDirectory, depth: current.depth + 1 });
      }
    }
  }

  return items.sort((left, right) => left.id.localeCompare(right.id));
}

function extractSkillDescription(content: string): string | undefined {
  const lines = content.split(/\r?\n/u);
  const frontmatter = parseFrontmatter(lines);

  if (frontmatter.description) {
    return normalizeDescription(frontmatter.description);
  }

  const contentLines = frontmatter.contentStartLine > 0 ? lines.slice(frontmatter.contentStartLine) : lines;
  let inCodeFence = false;

  for (const rawLine of contentLines) {
    const line = rawLine.trim();

    if (line.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }

    if (inCodeFence) {
      continue;
    }

    if (!line) {
      continue;
    }

    if (
      /^#{1,6}\s/u.test(line) ||
      /^---+$/u.test(line) ||
      /^\|/u.test(line) ||
      /^!\[/u.test(line) ||
      /^[a-z][a-z0-9_-]*\s*:\s+/iu.test(line)
    ) {
      continue;
    }

    const listItem = line.match(/^([-*+]|\d+\.)\s+(.+)$/u);
    const normalized = normalizeDescription(listItem?.[2] ?? line);

    if (!normalized) {
      continue;
    }

    if (normalized.length <= 220) {
      return normalized;
    }

    return `${normalized.slice(0, 217)}...`;
  }

  return undefined;
}

function inferOwnerMcpFromSkill(input: {
  id: string;
  name: string;
  location: string;
  description?: string;
}): string | undefined {
  const normalizedText = normalizeText(
    [input.id, input.name, input.location, input.description ?? ""].join(" "),
  );

  if (!normalizedText) {
    return undefined;
  }

  if (
    normalizedText.includes("skynet plan and gen fast") ||
    normalizedText.includes("use skynet plan gen fast") ||
    normalizedText.includes("plan gen fast")
  ) {
    return "skynet-plan-and-gen-fast";
  }

  if (
    normalizedText.includes("skynet fe") ||
    normalizedText.includes("banking fe mcp") ||
    /^fe[ -]/iu.test(input.name)
  ) {
    return "skynet-bank-fe-flow";
  }

  if (
    normalizedText.includes("via skynet base cli") ||
    normalizedText.includes("using skynet base cli") ||
    normalizedText.includes("skill seatalk") ||
    normalizedText.includes("skill jira") ||
    normalizedText.includes("skill confluence") ||
    normalizedText.includes("skill google") ||
    normalizedText.includes("skill log") ||
    normalizedText.includes("skynet cli") ||
    normalizedText.includes("skynet diagnose") ||
    normalizedText.includes("measurement")
  ) {
    return "skynet-base";
  }

  if (normalizedText.includes("gitnexus")) {
    return "gitnexus";
  }

  return undefined;
}

function extractSkillOwnerMcp(content: string): string | undefined {
  const lines = content.split(/\r?\n/u);
  const frontmatter = parseFrontmatter(lines);
  const fromFrontmatter = extractFrontmatterOwnerMcp(frontmatter.frontmatterLines);

  if (fromFrontmatter) {
    return fromFrontmatter;
  }

  const contentLines = frontmatter.contentStartLine > 0 ? lines.slice(frontmatter.contentStartLine) : lines;
  return extractOwnerMcpFromContent(contentLines);
}

function parseFrontmatter(lines: string[]): {
  description?: string;
  frontmatterLines: string[];
  contentStartLine: number;
} {
  let firstContentLine = -1;

  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].trim().length > 0) {
      firstContentLine = index;
      break;
    }
  }

  if (firstContentLine === -1 || lines[firstContentLine].trim() !== "---") {
    return { frontmatterLines: [], contentStartLine: 0 };
  }

  for (let index = firstContentLine + 1; index < lines.length; index += 1) {
    const line = lines[index].trim();

    if (line === "---") {
      const frontmatterLines = lines.slice(firstContentLine + 1, index);
      return {
        description: extractFrontmatterValue(frontmatterLines, "description"),
        frontmatterLines,
        contentStartLine: index + 1,
      };
    }
  }

  return { frontmatterLines: [], contentStartLine: 0 };
}

function extractFrontmatterOwnerMcp(frontmatterLines: string[]): string | undefined {
  if (frontmatterLines.length === 0) {
    return undefined;
  }

  let inOwnerBlock = false;
  let ownerIndent = -1;

  for (const rawLine of frontmatterLines) {
    const sanitizedLine = stripInlineComment(rawLine);
    const line = sanitizedLine.trim();

    if (!line) {
      continue;
    }

    const indent = countLeadingSpaces(sanitizedLine);

    if (inOwnerBlock && indent <= ownerIndent) {
      inOwnerBlock = false;
    }

    const keyValueMatch = line.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/u);
    if (keyValueMatch?.[1]) {
      if (!isOwnerMcpKey(keyValueMatch[1])) {
        continue;
      }

      const inlineValue = keyValueMatch[2]?.trim() ?? "";
      if (inlineValue.length > 0) {
        const parsedInline = parseOwnerMcpValue(inlineValue);
        if (parsedInline) {
          return parsedInline;
        }
      } else {
        inOwnerBlock = true;
        ownerIndent = indent;
      }

      continue;
    }

    if (!inOwnerBlock || indent <= ownerIndent) {
      continue;
    }

    const listItemMatch = line.match(/^-+\s+(.+)$/u);
    const candidate = listItemMatch?.[1] ?? line;
    const parsed = parseOwnerMcpValue(candidate);
    if (parsed) {
      return parsed;
    }
  }

  return undefined;
}

function extractFrontmatterValue(frontmatterLines: string[], key: string): string | undefined {
  const pattern = new RegExp(`^${key}\\s*:\\s*(.+)$`, "iu");

  for (const rawLine of frontmatterLines) {
    const line = rawLine.trim();
    const match = line.match(pattern);

    if (!match || !match[1]) {
      continue;
    }

    const value = match[1].trim().replace(/^['"]|['"]$/gu, "");
    if (!value) {
      continue;
    }

    return value;
  }

  return undefined;
}

function extractOwnerMcpFromContent(lines: string[]): string | undefined {
  let inCodeFence = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }

    if (line.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }

    if (inCodeFence) {
      continue;
    }

    const ownerMatch = line.match(/(?:owner\s*mcp|mcp\s*owner|归属\s*mcp)\s*[:：]\s*(.+)$/iu);
    if (!ownerMatch?.[1]) {
      continue;
    }

    const parsed = parseOwnerMcpValue(ownerMatch[1]);
    if (parsed) {
      return parsed;
    }
  }

  return undefined;
}

function normalizeText(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/giu, " ")
    .trim();
}

function normalizeDescription(input: string): string {
  const normalized = input
    .replace(/\[([^\]]+)\]\([^)]+\)/gu, "$1")
    .replace(/`([^`]+)`/gu, "$1")
    .replace(/\s+/gu, " ")
    .trim();

  if (normalized.length <= 220) {
    return normalized;
  }

  return `${normalized.slice(0, 217)}...`;
}

function parseOwnerMcpValue(value: string): string | undefined {
  for (const candidate of parseFrontmatterEnvValues(value)) {
    const normalized = normalizeOwnerMcpIdentifier(candidate);
    if (normalized) {
      return normalized;
    }
  }

  return undefined;
}

function normalizeOwnerMcpIdentifier(value: string): string | null {
  const sanitized = value
    .trim()
    .replace(/^['"`]|['"`]$/gu, "")
    .replace(/^(?:id|mcp|owner)\s*[:=]\s*/iu, "")
    .replace(/^(?:mcpservers?|mcp_servers?)\./iu, "")
    .replace(/\s+/gu, "-")
    .trim();

  if (!sanitized) {
    return null;
  }

  if (/^(true|false|null)$/iu.test(sanitized)) {
    return null;
  }

  if (!/^[A-Za-z0-9._-]{2,}$/u.test(sanitized)) {
    return null;
  }

  return sanitized;
}

function isOwnerMcpKey(rawKey: string): boolean {
  const key = rawKey.trim();

  if (
    /(^|[._-])(owner[_-]?mcp|owner[_-]?mcp[_-]?id|mcp[_-]?owner|mcp[_-]?server|mcp[_-]?server[_-]?id|mcp)$/iu.test(
      key,
    )
  ) {
    return true;
  }

  const compactKey = key.replace(/[^A-Za-z0-9]+/gu, "").toLowerCase();
  return (
    compactKey.endsWith("ownermcp") ||
    compactKey.endsWith("ownermcpid") ||
    compactKey.endsWith("mcpowner") ||
    compactKey.endsWith("mcpserver") ||
    compactKey.endsWith("mcpserverid")
  );
}

function extractManualConfigHints(content: string): string[] {
  return extractSkillConfigRequirements(content)
    .filter((item) => item.category === "manual_required")
    .map((item) => item.key);
}

function extractSkillConfigRequirements(content: string): SkillConfigRequirement[] {
  const requirements = new Map<string, SkillConfigRequirement["category"]>();
  const lines = content.split(/\r?\n/u);
  const frontmatter = parseFrontmatter(lines);
  const contentLines = frontmatter.contentStartLine > 0 ? lines.slice(frontmatter.contentStartLine) : lines;
  const frontmatterRequirements = extractFrontmatterConfigRequirements(frontmatter.frontmatterLines);
  const hasFrontmatterManualRequirement = frontmatterRequirements.some(
    (item) => item.category === "manual_required",
  );

  for (const requirement of frontmatterRequirements) {
    const previous = requirements.get(requirement.key);
    requirements.set(requirement.key, mergeRequirementCategory(previous, requirement.category));
  }

  for (let index = 0; index < contentLines.length; index += 1) {
    const line = contentLines[index] ?? "";
    const normalizedLine = line.trim();

    if (!normalizedLine) {
      continue;
    }

    const category = classifyRequirementContext(contentLines, index);
    if (!category) {
      continue;
    }
    if (hasFrontmatterManualRequirement && category === "manual_required") {
      continue;
    }

    const candidates = extractConfigCandidatesFromLine(line);
    for (const candidate of candidates) {
      if (!isLikelyConfigKey(candidate)) {
        continue;
      }

      const previous = requirements.get(candidate);
      requirements.set(candidate, mergeRequirementCategory(previous, category));
    }
  }

  return [...requirements.entries()]
    .map(([key, category]) => ({
      key,
      category,
    }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

function extractFrontmatterConfigRequirements(frontmatterLines: string[]): SkillConfigRequirement[] {
  if (frontmatterLines.length === 0) {
    return [];
  }

  const requirements = new Map<string, SkillConfigRequirement["category"]>();
  const addManualRequirement = (candidate: string) => {
    const normalized = normalizeCandidate(candidate);

    if (!normalized || !isLikelyConfigKey(normalized)) {
      return;
    }

    const previous = requirements.get(normalized);
    requirements.set(normalized, mergeRequirementCategory(previous, "manual_required"));
  };

  let inRequiresBlock = false;
  let requiresIndent = -1;
  let inRequiresEnvBlock = false;
  let requiresEnvIndent = -1;

  for (const rawLine of frontmatterLines) {
    const sanitizedLine = stripInlineComment(rawLine);
    const line = sanitizedLine.trim();

    if (!line) {
      continue;
    }

    const indent = countLeadingSpaces(sanitizedLine);

    if (inRequiresEnvBlock && indent <= requiresEnvIndent) {
      inRequiresEnvBlock = false;
    }

    if (inRequiresBlock && indent <= requiresIndent) {
      inRequiresBlock = false;
      inRequiresEnvBlock = false;
    }

    const primaryEnvMatch = line.match(/^primaryEnv\s*:\s*(.+)$/iu);
    if (primaryEnvMatch?.[1]) {
      for (const key of parseFrontmatterEnvValues(primaryEnvMatch[1])) {
        addManualRequirement(key);
      }
      continue;
    }

    const requiresEnvMatch = line.match(/^requires\.env\s*:\s*(.+)$/iu);
    if (requiresEnvMatch?.[1]) {
      for (const key of parseFrontmatterEnvValues(requiresEnvMatch[1])) {
        addManualRequirement(key);
      }
      continue;
    }

    const requiresMatch = line.match(/^requires\s*:\s*(.*)$/iu);
    if (requiresMatch) {
      inRequiresBlock = true;
      requiresIndent = indent;
      inRequiresEnvBlock = false;

      const inlineValue = requiresMatch[1]?.trim();
      if (inlineValue) {
        for (const key of parseInlineRequiresEnvValues(inlineValue)) {
          addManualRequirement(key);
        }

        const inlineEnvMatch = inlineValue.match(/env\s*:\s*(.+)$/iu);
        if (inlineEnvMatch?.[1]) {
          for (const key of parseFrontmatterEnvValues(inlineEnvMatch[1])) {
            addManualRequirement(key);
          }
        }
      }
      continue;
    }

    if (!inRequiresBlock || indent <= requiresIndent) {
      continue;
    }

    const envBlockMatch = line.match(/^env\s*:\s*(.*)$/iu);
    if (envBlockMatch) {
      const inlineValue = envBlockMatch[1]?.trim();
      if (inlineValue) {
        for (const key of parseFrontmatterEnvValues(inlineValue)) {
          addManualRequirement(key);
        }
      } else {
        inRequiresEnvBlock = true;
        requiresEnvIndent = indent;
      }
      continue;
    }

    if (!inRequiresEnvBlock || indent <= requiresEnvIndent) {
      continue;
    }

    const envListItemMatch = line.match(/^-\s+(.+)$/u);
    if (!envListItemMatch?.[1]) {
      continue;
    }

    for (const key of parseFrontmatterEnvValues(envListItemMatch[1])) {
      addManualRequirement(key);
    }
  }

  return [...requirements.entries()]
    .map(([key, category]) => ({
      key,
      category,
    }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

function parseInlineRequiresEnvValues(value: string): string[] {
  const inlineEnvListMatch = value.match(/env\s*:\s*\[([^\]]+)\]/iu);
  if (!inlineEnvListMatch?.[1]) {
    return [];
  }

  return inlineEnvListMatch[1]
    .split(",")
    .map((item) => sanitizeFrontmatterScalar(item))
    .filter((item): item is string => Boolean(item));
}

function parseFrontmatterEnvValues(rawValue: string): string[] {
  const value = sanitizeFrontmatterScalar(rawValue);
  if (!value) {
    return [];
  }

  const inlineListMatch = value.match(/\[([^\]]*)\]/u);
  if (inlineListMatch) {
    const inlineList = inlineListMatch[1]?.trim() ?? "";
    if (!inlineList) {
      return [];
    }

    return inlineList
      .split(",")
      .map((item) => sanitizeFrontmatterScalar(item))
      .filter((item): item is string => Boolean(item));
  }

  return [value];
}

function sanitizeFrontmatterScalar(value: string): string | null {
  const normalized = value
    .trim()
    .replace(/,$/u, "")
    .replace(/[}\]]+$/u, (suffix) => (suffix === "]" ? suffix : ""))
    .replace(/^['"]|['"]$/gu, "")
    .trim();

  if (!normalized) {
    return null;
  }

  return normalized;
}

function stripInlineComment(value: string): string {
  let inSingleQuote = false;
  let inDoubleQuote = false;

  for (let index = 0; index < value.length; index += 1) {
    const char = value[index];

    if (char === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
      continue;
    }

    if (char === "\"" && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }

    if (char === "#" && !inSingleQuote && !inDoubleQuote) {
      return value.slice(0, index);
    }
  }

  return value;
}

function countLeadingSpaces(value: string): number {
  const match = value.match(/^(\s*)/u);
  return match?.[1]?.length ?? 0;
}

function extractConfigCandidatesFromLine(line: string): string[] {
  const candidates = new Set<string>();

  for (const match of line.matchAll(/\bkey\s+(?:get|set)\s+([A-Za-z][A-Za-z0-9_.-]{2,})\b/giu)) {
    addCandidate(candidates, match[1]);
  }

  for (const match of line.matchAll(/\bexport\s+([A-Za-z][A-Za-z0-9_]{2,})\s*=/giu)) {
    addCandidate(candidates, match[1]);
  }

  for (const match of line.matchAll(/\b([A-Za-z][A-Za-z0-9_.-]{2,})\s*=\s*[^=\s]/gu)) {
    addCandidate(candidates, match[1]);
  }

  for (const match of line.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/gu)) {
    if (looksStructuredConfigToken(match[1])) {
      addCandidate(candidates, match[1]);
    }
  }

  for (const match of line.matchAll(/[`"'“”‘’]([A-Za-z][A-Za-z0-9_.-]{2,})[`"'“”‘’]/gu)) {
    if (looksStructuredConfigToken(match[1])) {
      addCandidate(candidates, match[1]);
    }
  }

  for (const candidate of extractSemanticCandidates(line)) {
    addCandidate(candidates, candidate);
  }

  return [...candidates];
}

function extractSemanticCandidates(line: string): string[] {
  const normalized = line.toLowerCase();
  const semantic = new Set<string>();

  if (/(webhook\s*url|webhook|回调地址)/iu.test(normalized)) {
    semantic.add("WEBHOOK_URL");
  }

  return [...semantic];
}

function classifyRequirementContext(
  lines: string[],
  index: number,
): SkillConfigRequirement["category"] | null {
  const line = lines[index]?.trim() ?? "";
  const normalizedLine = line.toLowerCase();
  const nearestHeading = findNearestHeading(lines, index, 6)?.toLowerCase() ?? "";

  if (AUTO_CONTEXT_PATTERN.test(normalizedLine)) {
    return "automatic";
  }

  if (MANUAL_CONTEXT_PATTERN.test(normalizedLine)) {
    return "manual_required";
  }

  if (REQUIRED_WITH_CREDENTIAL_PATTERN.test(normalizedLine)) {
    return "manual_required";
  }

  if (OPTIONAL_CONTEXT_PATTERN.test(normalizedLine)) {
    return "optional";
  }

  if (
    nearestHeading &&
    CONFIG_HEADING_PATTERN.test(nearestHeading) &&
    (hasExplicitConfigSyntax(line) || looksLikeCredentialPhrase(normalizedLine))
  ) {
    if (OPTIONAL_CONTEXT_PATTERN.test(nearestHeading)) {
      return "optional";
    }

    if (AUTO_CONTEXT_PATTERN.test(nearestHeading)) {
      return "automatic";
    }

    return "manual_required";
  }

  return null;
}

function findNearestHeading(lines: string[], index: number, maxBacktrack: number) {
  const minIndex = Math.max(0, index - maxBacktrack);

  for (let cursor = index; cursor >= minIndex; cursor -= 1) {
    const line = lines[cursor]?.trim() ?? "";
    if (/^#{1,6}\s+/u.test(line)) {
      return line;
    }
  }

  return null;
}

function hasExplicitConfigSyntax(line: string) {
  return (
    /\bkey\s+(?:get|set)\s+[A-Za-z][A-Za-z0-9_.-]{2,}\b/iu.test(line) ||
    /\bexport\s+[A-Za-z][A-Za-z0-9_]{2,}\s*=/iu.test(line) ||
    /\b[A-Za-z][A-Za-z0-9_.-]{2,}\s*=\s*[^=\s]/u.test(line) ||
    /[`"'“”‘’][A-Za-z][A-Za-z0-9_.-]{2,}[`"'“”‘’]/u.test(line)
  );
}

function looksLikeCredentialPhrase(value: string) {
  return CREDENTIAL_PHRASE_PATTERN.test(value);
}

function looksStructuredConfigToken(token: string) {
  const normalized = normalizeCandidate(token);
  if (!normalized) {
    return false;
  }

  if (/^https?:\/\//iu.test(normalized) || normalized.includes("/")) {
    return false;
  }

  if (CONFIG_TOKEN_STOPWORDS.has(normalized.toLowerCase())) {
    return false;
  }

  if (/^[A-Z][A-Z0-9_]{2,}$/u.test(normalized)) {
    return true;
  }

  return /[_\-.]/u.test(normalized) || /[a-z][A-Z]/u.test(normalized);
}

function mergeRequirementCategory(
  previous: SkillConfigRequirement["category"] | undefined,
  next: SkillConfigRequirement["category"],
): SkillConfigRequirement["category"] {
  if (!previous) {
    return next;
  }

  const priority: Record<SkillConfigRequirement["category"], number> = {
    manual_required: 3,
    automatic: 2,
    optional: 1,
  };

  return priority[next] >= priority[previous] ? next : previous;
}

function addCandidate(target: Set<string>, candidate: string) {
  const normalized = normalizeCandidate(candidate);
  if (!normalized) {
    return;
  }

  target.add(normalized);
}

function normalizeCandidate(value: string): string | null {
  const normalized = value
    .trim()
    .replace(/^[`"'“”‘’]+|[`"'“”‘’]+$/gu, "")
    .replace(/^[\[\]{}()]+|[\[\]{}()]+$/gu, "")
    .replace(/[,:;]+$/gu, "")
    .trim();

  if (!normalized) {
    return null;
  }

  return normalized;
}

function isLikelyConfigKey(token: string) {
  const normalized = token.trim();
  if (normalized.length < 3) {
    return false;
  }

  if (/^https?:\/\//iu.test(normalized) || normalized.includes("/")) {
    return false;
  }

  const lower = normalized.toLowerCase();

  if (CONFIG_TOKEN_STOPWORDS.has(lower)) {
    return false;
  }

  if (lower.startsWith("mcpservers.") || lower.startsWith("mcp_servers.")) {
    return false;
  }

  if (/^[A-Z][A-Z0-9_]{2,}$/u.test(normalized)) {
    if (!normalized.includes("_")) {
      return false;
    }

    if (DISALLOWED_UPPER_PREFIXES.some((prefix) => normalized.startsWith(prefix))) {
      return false;
    }

    const segments = normalized.split("_").filter((segment) => segment.length > 0);
    if (segments.length === 0) {
      return false;
    }

    if (segments[0] && PLATFORM_ENV_PREFIXES.has(segments[0])) {
      return true;
    }

    return segments.some((segment) => CONFIG_SIGNAL_SEGMENTS.has(segment.toLowerCase()));
  }

  const hasStructuredForm =
    /[_\-.]/u.test(normalized) || /[a-z][A-Z]/u.test(normalized) || /\d/u.test(normalized);

  if (!hasStructuredForm) {
    return false;
  }

  const normalizedForMatch = lower
    .replace(/([a-z])([A-Z])/gu, "$1_$2")
    .replace(/[-.]/gu, "_");
  if (DISALLOWED_LOWER_PREFIX_PATTERN.test(normalizedForMatch)) {
    return false;
  }

  const segments = normalizedForMatch.split("_").filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return false;
  }

  if (segments[0] && DISALLOWED_LOWER_KEY_PREFIX_PATTERN.test(segments[0])) {
    return false;
  }

  return segments.some((segment) => {
    if (LOWER_CONFIG_SIGNAL_SEGMENTS.has(segment)) {
      return true;
    }

    if (segment.endsWith("s") && LOWER_CONFIG_SIGNAL_SEGMENTS.has(segment.slice(0, -1))) {
      return true;
    }

    return false;
  });
}

const CONFIG_TOKEN_STOPWORDS = new Set([
  "config",
  "configuration",
  "required",
  "requirements",
  "optional",
  "automatic",
  "manual",
  "skill",
  "skills",
  "command",
  "commands",
  "before",
  "after",
  "any",
  "running",
  "execute",
  "user",
  "users",
  "value",
  "values",
  "string",
  "number",
  "boolean",
  "true",
  "false",
  "null",
  "json",
  "yaml",
  "toml",
  "bash",
  "shell",
  "node",
  "python",
  "mcp",
  "server",
  "servers",
  "env",
  "environment",
  "variable",
  "variables",
  "url",
  "endpoint",
  "id",
  "host",
  "port",
  "region",
  "username",
  "email",
  "path",
  "home",
  "account",
  "model",
  "token",
  "key",
  "secret",
  "password",
]);

const AUTO_CONTEXT_PATTERN =
  /(automatically configured|auto[- ]?check|auto[- ]?configure|no manual .* needed|oauth is automatically configured|无需手动|自动配置|自动获取|已自动配置|自动完成)/iu;

const OPTIONAL_CONTEXT_PATTERN =
  /(optional|override|can use|if needed|when needed|if re-authorization is needed|可选|按需|可以不配置|可覆盖|按需配置|非必需)/iu;

const MANUAL_CONTEXT_PATTERN =
  /(before executing|before running|prerequisites?|configure|configures|check and configure|setup token|key get|key set|credentials not configured|if missing|user configures|provide .* value|set .* to|requires?.*(credentials?|keys?|tokens?|secrets?|passwords?|endpoint|base[-_ ]?url|webhook|client[-_ ]?id|client[-_ ]?secret|username|password|proxy)|需要配置|必须配置|先配置|手动配置|前置条件|执行前|需要先配置|请先配置|配置后可用|首次使用.*配置)/iu;

const CONFIG_HEADING_PATTERN =
  /(config|configuration|credential|credentials|prerequisite|setup|environment variables?|env vars?|配置|凭证|密钥|前置)/iu;

const REQUIRED_WITH_CREDENTIAL_PATTERN =
  /(\brequired\b|\bmust\b).*(token|api[_ ]?key|apikey|credentials?|secret|password|webhook|endpoint|base[-_ ]?url|client[-_ ]?id|client[-_ ]?secret|username|environment variables?|credentials?)/iu;

const CREDENTIAL_PHRASE_PATTERN =
  /(environment variables?|env vars?|配置项|环境变量|凭证|密钥|token|api[_ ]?key|apikey|base[_ ]?url|endpoint|client[_ ]?id|client[_ ]?secret|username|password|webhook|代理|端口|主机|region|邮箱)/iu;

const CONFIG_SIGNAL_SEGMENTS = new Set([
  "api",
  "apikey",
  "key",
  "token",
  "accesstoken",
  "authtoken",
  "secret",
  "clientid",
  "clientsecret",
  "password",
  "client",
  "app",
  "org",
  "tenant",
  "project",
  "workspace",
  "endpoint",
  "url",
  "host",
  "port",
  "region",
  "webhook",
  "proxy",
  "credential",
  "auth",
  "username",
  "email",
  "path",
  "home",
  "account",
  "model",
]);

const PLATFORM_ENV_PREFIXES = new Set(["OMX", "MCP", "SKILL", "CODEX", "CURSOR", "CLAUDE", "WORKBUDDY"]);

const DISALLOWED_UPPER_PREFIXES = ["HAS_", "ALL_", "ANY_", "FRAME_", "TEXT_", "SHAPE_", "NOT_"];

const DISALLOWED_LOWER_PREFIX_PATTERN = /^(has_|all_|any_|check_|read_|write_|list_|run_|use_)/u;
const DISALLOWED_LOWER_KEY_PREFIX_PATTERN = /^(has|all|any|check|read|write|list|run|use|import|generated)$/u;

const LOWER_CONFIG_SIGNAL_SEGMENTS = new Set([
  "api",
  "apikey",
  "key",
  "token",
  "accesstoken",
  "authtoken",
  "secret",
  "clientid",
  "clientsecret",
  "password",
  "client",
  "app",
  "org",
  "tenant",
  "project",
  "workspace",
  "endpoint",
  "url",
  "webhook",
  "proxy",
  "credential",
  "auth",
  "username",
  "email",
  "host",
  "port",
  "region",
]);
