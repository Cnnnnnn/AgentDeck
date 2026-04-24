export function parseJsonc(text: string): unknown | null {
  try {
    return JSON.parse(removeTrailingCommas(stripJsonComments(text)));
  } catch {
    return null;
  }
}

function stripJsonComments(text: string): string {
  let output = "";
  let inString = false;
  let isEscaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let index = 0; index < text.length; index += 1) {
    const current = text[index];
    const next = text[index + 1];

    if (inLineComment) {
      if (current === "\n") {
        inLineComment = false;
        output += current;
      }
      continue;
    }

    if (inBlockComment) {
      if (current === "*" && next === "/") {
        inBlockComment = false;
        index += 1;
      }
      continue;
    }

    if (inString) {
      output += current;

      if (isEscaped) {
        isEscaped = false;
        continue;
      }

      if (current === "\\") {
        isEscaped = true;
        continue;
      }

      if (current === '"') {
        inString = false;
      }

      continue;
    }

    if (current === '"') {
      inString = true;
      output += current;
      continue;
    }

    if (current === "/" && next === "/") {
      inLineComment = true;
      index += 1;
      continue;
    }

    if (current === "/" && next === "*") {
      inBlockComment = true;
      index += 1;
      continue;
    }

    output += current;
  }

  return output;
}

function removeTrailingCommas(text: string): string {
  let output = "";
  let inString = false;
  let isEscaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const current = text[index];

    if (inString) {
      output += current;

      if (isEscaped) {
        isEscaped = false;
        continue;
      }

      if (current === "\\") {
        isEscaped = true;
        continue;
      }

      if (current === '"') {
        inString = false;
      }

      continue;
    }

    if (current === '"') {
      inString = true;
      output += current;
      continue;
    }

    if (current === ",") {
      const nextNonWhitespace = findNextNonWhitespace(text, index + 1);

      if (nextNonWhitespace === "]" || nextNonWhitespace === "}") {
        continue;
      }
    }

    output += current;
  }

  return output;
}

function findNextNonWhitespace(text: string, startIndex: number): string | null {
  for (let index = startIndex; index < text.length; index += 1) {
    const current = text[index];

    if (!/\s/.test(current)) {
      return current;
    }
  }

  return null;
}
