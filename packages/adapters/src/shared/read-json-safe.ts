import { readFile } from "node:fs/promises";

export async function readJsonSafe<T>(pathValue: string): Promise<T | null> {
  try {
    const content = await readFile(pathValue, "utf8");
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}
