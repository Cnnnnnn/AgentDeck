import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, join } from "node:path";

export async function detectBinary(name: string): Promise<boolean> {
  const pathValue = process.env.PATH;

  if (!pathValue) {
    return false;
  }

  for (const dir of pathValue.split(delimiter)) {
    if (!dir) {
      continue;
    }

    try {
      await access(join(dir, name), constants.X_OK);
      return true;
    } catch {
      continue;
    }
  }

  return false;
}
