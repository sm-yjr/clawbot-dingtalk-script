import { access } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";

export async function which(bin: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const p = env.PATH ?? "";
  const parts = p.split(path.delimiter).filter(Boolean);
  for (const dir of parts) {
    const full = path.join(dir, bin);
    try {
      await access(full, constants.X_OK);
      return full;
    } catch {
      // continue
    }
  }
  return null;
}

