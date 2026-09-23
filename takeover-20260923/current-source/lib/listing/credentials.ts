import { readFileSync, statSync } from "node:fs";

// Server-only. Values are never returned in API responses or client props.
export function credential(name: string): string {
  const filename = process.env[`${name}_FILE`]?.trim();
  if (filename) {
    try {
      const info = statSync(filename);
      if (!info.isFile() || info.size > 65536) return "";
      return readFileSync(filename, "utf8").trim();
    } catch {
      return "";
    }
  }
  return process.env[name]?.trim() || "";
}

export function hasCredentials(...names: string[]): boolean {
  return names.every((name) => Boolean(credential(name)));
}
