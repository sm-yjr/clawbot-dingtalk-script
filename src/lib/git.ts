import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { run, runCapture } from "./exec.js";
import { which } from "./which.js";
import type { Logger } from "./logging.js";
import { githubUrl } from "./mirrors.js";

export interface GitInstallOptions {
  env: NodeJS.ProcessEnv;
  repoDir: string;
  update: boolean;
  useCnMirror: boolean;
  logger: Logger;
  verbose: boolean;
}

export async function detectOpenclawCheckout(dir: string): Promise<string | null> {
  const pkg = path.join(dir, "package.json");
  const workspace = path.join(dir, "pnpm-workspace.yaml");
  if (!existsSync(pkg) || !existsSync(workspace)) return null;
  try {
    const json = JSON.parse(await fs.readFile(pkg, "utf8")) as { name?: string };
    if (json.name === "clawdbot" || json.name === "openclaw") return dir;
  } catch {
    return null;
  }
  return null;
}

async function ensurePnpm(env: NodeJS.ProcessEnv, verbose: boolean): Promise<boolean> {
  if (await which("pnpm", env)) return true;
  if (await which("corepack", env)) {
    await run("corepack", ["enable"], { env, stdio: verbose ? "inherit" : "pipe" });
    const code = await run("corepack", ["prepare", "pnpm@latest", "--activate"], {
      env,
      stdio: verbose ? "inherit" : "pipe",
    });
    return code === 0;
  }
  const code = await run("npm", ["install", "-g", "pnpm"], { env, stdio: verbose ? "inherit" : "pipe" });
  return code === 0;
}

async function cleanupLegacySubmodules(repoDir: string): Promise<void> {
  const legacy = path.join(repoDir, "Peekaboo");
  if (existsSync(legacy)) {
    await fs.rm(legacy, { recursive: true, force: true });
  }
}

export async function installFromGit(options: GitInstallOptions): Promise<boolean> {
  const repoUrl = githubUrl("https://github.com/anthropics/openclaw.git", options.useCnMirror);
  const { repoDir, env, update, logger, verbose } = options;

  if (!(await which("git", env))) {
    logger.warn("git not found in PATH");
    return false;
  }

  if (!(await ensurePnpm(env, verbose))) {
    logger.warn("pnpm not available");
    return false;
  }

  if (!existsSync(repoDir)) {
    logger.info(`Cloning Openclaw from ${repoUrl}`);
    const code = await run("git", ["clone", repoUrl, repoDir], { env, stdio: verbose ? "inherit" : "pipe" });
    if (code !== 0) return false;
  }

  if (update) {
    const status = await runCapture("git", ["-C", repoDir, "status", "--porcelain"], { env });
    if (status.exitCode === 0 && status.stdout.trim() === "") {
      await run("git", ["-C", repoDir, "pull", "--rebase"], { env, stdio: verbose ? "inherit" : "pipe" });
    } else {
      logger.warn("Repo is dirty; skipping git pull");
    }
  }

  await cleanupLegacySubmodules(repoDir);

  await run("pnpm", ["-C", repoDir, "install"], { env, stdio: verbose ? "inherit" : "pipe" });
  const uiCode = await run("pnpm", ["-C", repoDir, "ui:build"], { env, stdio: verbose ? "inherit" : "pipe" });
  if (uiCode !== 0) {
    logger.warn("UI build failed; continuing");
  }
  const buildCode = await run("pnpm", ["-C", repoDir, "build"], { env, stdio: verbose ? "inherit" : "pipe" });
  if (buildCode !== 0) return false;

  const binDir = path.join(os.homedir(), ".local", "bin");
  await fs.mkdir(binDir, { recursive: true });
  const wrapper = path.join(binDir, "openclaw");
  const script = `#!/usr/bin/env bash\nset -euo pipefail\nexec node "${repoDir}/dist/entry.js" "$@"\n`;
  await fs.writeFile(wrapper, script, { mode: 0o755 });
  await fs.chmod(wrapper, 0o755);
  return true;
}
