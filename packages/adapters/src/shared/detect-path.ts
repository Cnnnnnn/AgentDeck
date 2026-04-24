import { access } from "node:fs/promises";
import { expandHome } from "./expand-home.js";

export async function detectPath(pathValue: string): Promise<boolean> {
  try {
    await access(expandHome(pathValue));
    return true;
  } catch (error) {
    if (isMissingPathError(error)) {
      return false;
    }

    throw error;
  }
}

function isMissingPathError(error: unknown): error is NodeJS.ErrnoException {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }

  return error.code === "ENOENT" || error.code === "ENOTDIR";
}
