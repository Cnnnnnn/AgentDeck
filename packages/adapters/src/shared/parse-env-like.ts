export function parseEnvLikeVariables(content: string): Record<string, string> {
  const variables: Record<string, string> = {};
  const lines = content.split(/\r?\n/u);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }

    const dotenvMatch = line.match(/^export\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/u)
      ?? line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.+)$/u);

    if (dotenvMatch) {
      const key = dotenvMatch[1];
      const value = normalizeEnvValue(dotenvMatch[2] ?? "");

      if (key && value !== null) {
        variables[key] = value;
      }
      continue;
    }

    const fishMatch = line.match(/^set\s+-gx\s+([A-Za-z_][A-Za-z0-9_]*)\s+(.+)$/u);
    if (fishMatch) {
      const key = fishMatch[1];
      const value = normalizeEnvValue(fishMatch[2] ?? "");

      if (key && value !== null) {
        variables[key] = value;
      }
    }
  }

  return variables;
}

function normalizeEnvValue(rawValue: string): string | null {
  const value = rawValue.trim();

  if (!value) {
    return "";
  }

  if (
    (value.startsWith("\"") && value.endsWith("\"")) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  const commentIndex = value.indexOf(" #");
  if (commentIndex >= 0) {
    return value.slice(0, commentIndex).trim();
  }

  return value;
}
