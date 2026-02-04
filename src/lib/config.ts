import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export type JsonObject = Record<string, unknown>;

export const CONFIG_DIR = path.join(os.homedir(), ".openclaw");
export const CONFIG_FILE = path.join(CONFIG_DIR, "openclaw.json");

export async function readConfig(): Promise<JsonObject | null> {
  try {
    const data = await fs.readFile(CONFIG_FILE, "utf8");
    return JSON.parse(data) as JsonObject;
  } catch {
    return null;
  }
}

export async function configExists(): Promise<boolean> {
  try {
    await fs.access(CONFIG_FILE);
    return true;
  } catch {
    return false;
  }
}

export async function backupConfig(): Promise<string | null> {
  if (!(await configExists())) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupFile = path.join(CONFIG_DIR, `openclaw.json.bak-${stamp}`);
  try {
    await fs.copyFile(CONFIG_FILE, backupFile);
    return backupFile;
  } catch {
    return null;
  }
}

export async function writeConfig(config: JsonObject, options?: { backup?: boolean }): Promise<void> {
  await fs.mkdir(CONFIG_DIR, { recursive: true });

  const backup = options?.backup ?? true;
  if (backup) {
    await backupConfig();
  }

  const json = JSON.stringify(config, null, 2) + "\n";
  await fs.writeFile(CONFIG_FILE, json, "utf8");
}

export function getByDotPath(obj: unknown, dotPath: string): unknown {
  if (!dotPath) return obj;
  const parts = dotPath.split(".").filter(Boolean);
  let cur: any = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = cur[p];
  }
  return cur;
}

export function setByDotPath(obj: JsonObject, dotPath: string, value: unknown): void {
  const parts = dotPath.split(".").filter(Boolean);
  if (parts.length === 0) return;

  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur[k] == null || typeof cur[k] !== "object") cur[k] = {};
    cur = cur[k];
  }
  cur[parts[parts.length - 1]!] = value;
}

export function deleteByDotPath(obj: JsonObject, dotPath: string): void {
  const parts = dotPath.split(".").filter(Boolean);
  if (parts.length === 0) return;

  let cur: any = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    const k = parts[i]!;
    if (cur == null || typeof cur !== "object") return;
    cur = cur[k];
  }
  if (cur && typeof cur === "object") {
    delete cur[parts[parts.length - 1]!];
  }
}

export interface ModelOption {
  id: string;
  name: string;
}

export async function readAvailableModels(): Promise<ModelOption[]> {
  const cfg = await readConfig();
  if (!cfg) return [];
  const providers = (cfg as any).models?.providers ?? {};
  const out: ModelOption[] = [];
  for (const [providerName, provider] of Object.entries(providers)) {
    const models = (provider as any)?.models ?? [];
    if (!Array.isArray(models)) continue;
    for (const m of models) {
      const id = (m as any)?.id;
      if (!id || typeof id !== "string") continue;
      const name = (m as any)?.name ?? id;
      out.push({ id: `${providerName}/${id}`, name: String(name) });
    }
  }
  return out;
}

export async function showCurrentConfig(): Promise<string> {
  try {
    const raw = await fs.readFile(CONFIG_FILE, "utf8");
    try {
      const json = JSON.parse(raw);
      return JSON.stringify(json, null, 2);
    } catch {
      return raw;
    }
  } catch {
    return "配置文件不存在";
  }
}

export interface MigrationResult {
  status: "migrated" | "nochange" | "missing" | "invalid";
  backupPath?: string | null;
}

export async function migrateBrowserControlUrl(): Promise<MigrationResult> {
  const exists = await configExists();
  if (!exists) return { status: "missing" };

  let cfg: any;
  try {
    const raw = await fs.readFile(CONFIG_FILE, "utf8");
    cfg = JSON.parse(raw);
  } catch {
    return { status: "invalid" };
  }

  const keys = ["controlURL", "controlUrl", "control_url"];
  let changed = false;

  const browser = cfg?.browser as Record<string, any> | undefined;
  if (browser && typeof browser === "object") {
    const current = firstString(browser, keys);
    if ((browser.cdpUrl === undefined || browser.cdpUrl === null || browser.cdpUrl === "") && current) {
      browser.cdpUrl = current;
      changed = true;
    }
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(browser, k)) {
        delete browser[k];
        changed = true;
      }
    }

    const profiles = browser.profiles as Record<string, any> | undefined;
    if (profiles && typeof profiles === "object") {
      for (const profile of Object.values(profiles)) {
        if (!profile || typeof profile !== "object") continue;
        const pCurrent = firstString(profile, keys);
        if ((profile.cdpUrl === undefined || profile.cdpUrl === null || profile.cdpUrl === "") && pCurrent) {
          (profile as any).cdpUrl = pCurrent;
          changed = true;
        }
        for (const k of keys) {
          if (Object.prototype.hasOwnProperty.call(profile, k)) {
            delete (profile as any)[k];
            changed = true;
          }
        }
      }
    }
  }

  if (!changed) return { status: "nochange" };

  const backupPath = await backupConfig();
  await writeConfig(cfg as JsonObject, { backup: false });
  return { status: "migrated", backupPath };
}

function firstString(obj: Record<string, any>, keys: string[]): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v;
  }
  return undefined;
}
