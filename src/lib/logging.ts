import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";

export type LogLevel = "debug" | "info" | "warn" | "error";

const LEVEL_VALUE: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

export interface LoggerOptions {
  enabled: boolean;
  level: LogLevel;
  logDir?: string;
  logFile?: string;
  history?: number;
}

export interface Logger {
  enabled: boolean;
  level: LogLevel;
  file?: string;
  debug: (msg: string) => void;
  info: (msg: string) => void;
  warn: (msg: string) => void;
  error: (msg: string) => void;
}

function timestamp() {
  return new Date().toISOString().replace("T", " ").split(".")[0]!;
}

async function ensureDir(dir: string) {
  await fs.mkdir(dir, { recursive: true });
}

async function cleanupLogs(dir: string, history: number) {
  try {
    const items = await fs.readdir(dir);
    const logs = items.filter((f) => f.startsWith("install-") && f.endsWith(".log")).sort().reverse();
    const toDelete = logs.slice(history);
    await Promise.all(toDelete.map((f) => fs.rm(path.join(dir, f), { force: true })));
  } catch {
    // ignore
  }
}

async function createSymlink(target: string, link: string) {
  try {
    await fs.rm(link, { force: true });
  } catch {
    // ignore
  }
  try {
    await fs.symlink(target, link);
  } catch {
    // ignore
  }
}

export async function initLogger(options: LoggerOptions): Promise<Logger> {
  if (!options.enabled) {
    return {
      enabled: false,
      level: options.level,
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
    };
  }

  const logDir = options.logDir ?? path.join(os.homedir(), ".openclaw", "logs");
  await ensureDir(logDir);

  let file = options.logFile;
  if (!file) {
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    file = path.join(logDir, `install-${stamp}.log`);
  } else {
    await ensureDir(path.dirname(file));
  }

  await fs.writeFile(file, "", { flag: "a" });

  if (path.dirname(file) === logDir) {
    await createSymlink(file, path.join(logDir, "install.log"));
  }

  await cleanupLogs(logDir, options.history ?? 5);

  const log = async (level: LogLevel, msg: string) => {
    if (LEVEL_VALUE[level] < LEVEL_VALUE[options.level]) return;
    const line = `[${timestamp()}] [${level.toUpperCase()}] ${msg}\n`;
    try {
      await fs.appendFile(file!, line);
    } catch {
      // ignore
    }
  };

  await log("info", "=== Openclaw Installer Log Started ===");
  await log("info", `Log file: ${file}`);

  return {
    enabled: true,
    level: options.level,
    file,
    debug: (msg) => void log("debug", msg),
    info: (msg) => void log("info", msg),
    warn: (msg) => void log("warn", msg),
    error: (msg) => void log("error", msg),
  };
}

