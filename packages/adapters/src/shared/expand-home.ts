import { homedir } from "node:os";

export function expandHome(pathValue: string): string {
  if (pathValue === "~") {
    return homedir();
  }

  if (pathValue.startsWith("~/")) {
    return `${homedir()}/${pathValue.slice(2)}`;
  }

  return pathValue;
}
