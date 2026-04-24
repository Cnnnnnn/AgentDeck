export function parseTomlLite(text: string): Record<string, unknown> {
  const document: Record<string, unknown> = {};
  let currentTablePath: string[] = [];
  const lines = text.split(/\r?\n/u);

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = stripTomlComment(lines[lineIndex]).trim();

    if (!line) {
      continue;
    }

    if (line.startsWith("[") && line.endsWith("]")) {
      currentTablePath = splitTomlPath(line.slice(1, -1).trim());
      ensureTable(document, currentTablePath);
      continue;
    }

    const assignmentIndex = findAssignmentIndex(line);

    if (assignmentIndex === -1) {
      continue;
    }

    const keyPath = splitTomlPath(line.slice(0, assignmentIndex).trim());
    const consumedValue = consumeTomlValue(lines, lineIndex, line.slice(assignmentIndex + 1).trim());
    const rawValue = consumedValue.value;
    const target = ensureTable(document, currentTablePath);
    setTomlValue(target, keyPath, parseTomlValue(rawValue));
    lineIndex = consumedValue.endLineIndex;
  }

  return document;
}

type TomlQuote = '"' | "'" | null;

function ensureTable(
  root: Record<string, unknown>,
  pathSegments: string[],
): Record<string, unknown> {
  let current = root;

  for (const segment of pathSegments) {
    const nextValue = current[segment];

    if (!isRecord(nextValue)) {
      current[segment] = {};
    }

    current = current[segment] as Record<string, unknown>;
  }

  return current;
}

function setTomlValue(
  target: Record<string, unknown>,
  keyPath: string[],
  value: unknown,
): void {
  const lastIndex = keyPath.length - 1;
  const container = ensureTable(target, keyPath.slice(0, lastIndex));
  container[keyPath[lastIndex]] = value;
}

function parseTomlValue(rawValue: string): unknown {
  if (rawValue.startsWith('"') && rawValue.endsWith('"')) {
    return JSON.parse(rawValue);
  }

  if (rawValue.startsWith("'") && rawValue.endsWith("'")) {
    return rawValue.slice(1, -1);
  }

  if (rawValue === "true" || rawValue === "false") {
    return rawValue === "true";
  }

  if (/^-?\d+(\.\d+)?$/u.test(rawValue)) {
    return Number(rawValue);
  }

  if (rawValue.startsWith("[") && rawValue.endsWith("]")) {
    const inner = rawValue.slice(1, -1).trim();

    if (!inner) {
      return [];
    }

    return splitTomlEntries(inner).map((entry) => parseTomlValue(entry.trim()));
  }

  if (rawValue.startsWith("{") && rawValue.endsWith("}")) {
    const inner = rawValue.slice(1, -1).trim();

    if (!inner) {
      return {};
    }

    const inlineTable: Record<string, unknown> = {};

    splitTomlEntries(inner).forEach((entry) => {
      const assignmentIndex = findAssignmentIndex(entry);

      if (assignmentIndex === -1) {
        return;
      }

      const keyPath = splitTomlPath(entry.slice(0, assignmentIndex).trim());
      const value = parseTomlValue(entry.slice(assignmentIndex + 1).trim());
      setTomlValue(inlineTable, keyPath, value);
    });

    return inlineTable;
  }

  return rawValue;
}

function splitTomlEntries(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: TomlQuote = null;
  let isEscaped = false;
  let arrayDepth = 0;
  let inlineTableDepth = 0;

  for (let index = 0; index < text.length; index += 1) {
    const currentChar = text[index];

    if (quote !== null) {
      current += currentChar;

      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));

      continue;
    }

    if (currentChar === '"' || currentChar === "'") {
      current += currentChar;
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));
      continue;
    }

    if (currentChar === "[") {
      arrayDepth += 1;
      current += currentChar;
      continue;
    }

    if (currentChar === "]") {
      arrayDepth = Math.max(0, arrayDepth - 1);
      current += currentChar;
      continue;
    }

    if (currentChar === "{") {
      inlineTableDepth += 1;
      current += currentChar;
      continue;
    }

    if (currentChar === "}") {
      inlineTableDepth = Math.max(0, inlineTableDepth - 1);
      current += currentChar;
      continue;
    }

    if (currentChar === ",") {
      if (arrayDepth === 0 && inlineTableDepth === 0) {
        if (current.trim()) {
          segments.push(current);
        }

        current = "";
        continue;
      }

      current += currentChar;
      continue;
    }

    current += currentChar;
  }

  if (current.trim()) {
    segments.push(current);
  }

  return segments;
}

function consumeTomlValue(
  lines: string[],
  startLineIndex: number,
  initialValue: string,
): { value: string; endLineIndex: number } {
  let value = initialValue;
  let endLineIndex = startLineIndex;

  while (value && !isTomlValueComplete(value) && endLineIndex + 1 < lines.length) {
    endLineIndex += 1;
    const nextLine = stripTomlComment(lines[endLineIndex]).trim();

    if (!nextLine) {
      continue;
    }

    value = `${value}\n${nextLine}`;
  }

  return { value, endLineIndex };
}

function isTomlValueComplete(value: string): boolean {
  let quote: TomlQuote = null;
  let isEscaped = false;
  let arrayDepth = 0;
  let inlineTableDepth = 0;

  for (let index = 0; index < value.length; index += 1) {
    const currentChar = value[index];

    if (quote !== null) {
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));
      continue;
    }

    if (currentChar === '"' || currentChar === "'") {
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));
      continue;
    }

    if (currentChar === "[") {
      arrayDepth += 1;
      continue;
    }

    if (currentChar === "]") {
      arrayDepth = Math.max(0, arrayDepth - 1);
      continue;
    }

    if (currentChar === "{") {
      inlineTableDepth += 1;
      continue;
    }

    if (currentChar === "}") {
      inlineTableDepth = Math.max(0, inlineTableDepth - 1);
      continue;
    }
  }

  return quote === null && arrayDepth === 0 && inlineTableDepth === 0;
}

function splitTomlPath(text: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: TomlQuote = null;
  let isEscaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const currentChar = text[index];

    if (quote !== null) {
      current += currentChar;
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));
      continue;
    }

    if (currentChar === '"' || currentChar === "'") {
      current += currentChar;
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, currentChar));
      continue;
    }

    if (currentChar === ".") {
      if (current) {
        segments.push(parseTomlKeySegment(current));
        current = "";
      }
      continue;
    }

    current += currentChar;
  }

  if (current) {
    segments.push(parseTomlKeySegment(current));
  }

  return segments.filter(Boolean);
}

function findAssignmentIndex(line: string): number {
  let quote: TomlQuote = null;
  let isEscaped = false;

  for (let index = 0; index < line.length; index += 1) {
    const current = line[index];

    if (quote !== null) {
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, current));
      continue;
    }

    if (current === '"' || current === "'") {
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, current));
      continue;
    }

    if (current === "=") {
      return index;
    }
  }

  return -1;
}

function stripTomlComment(line: string): string {
  let output = "";
  let quote: TomlQuote = null;
  let isEscaped = false;

  for (let index = 0; index < line.length; index += 1) {
    const current = line[index];

    if (quote !== null) {
      output += current;
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, current));

      continue;
    }

    if (current === '"' || current === "'") {
      output += current;
      ({ quote, isEscaped } = advanceTomlQuoteState(quote, isEscaped, current));
      continue;
    }

    if (current === "#") {
      break;
    }

    output += current;
  }

  return output;
}

function parseTomlKeySegment(segment: string): string {
  const trimmedSegment = segment.trim();

  if (trimmedSegment.startsWith('"') && trimmedSegment.endsWith('"')) {
    return JSON.parse(trimmedSegment);
  }

  if (trimmedSegment.startsWith("'") && trimmedSegment.endsWith("'")) {
    return trimmedSegment.slice(1, -1);
  }

  return trimmedSegment;
}

function advanceTomlQuoteState(
  quote: TomlQuote,
  isEscaped: boolean,
  currentChar: string,
): { quote: TomlQuote; isEscaped: boolean } {
  if (quote === '"') {
    if (isEscaped) {
      return { quote, isEscaped: false };
    }

    if (currentChar === "\\") {
      return { quote, isEscaped: true };
    }

    if (currentChar === '"') {
      return { quote: null, isEscaped: false };
    }

    return { quote, isEscaped: false };
  }

  if (quote === "'") {
    return {
      quote: currentChar === "'" ? null : quote,
      isEscaped: false,
    };
  }

  if (currentChar === '"' || currentChar === "'") {
    return { quote: currentChar, isEscaped: false };
  }

  return { quote: null, isEscaped: false };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatTomlKeySegment(segment: string): string {
  return /^[A-Za-z0-9_-]+$/u.test(segment) ? segment : JSON.stringify(segment);
}
