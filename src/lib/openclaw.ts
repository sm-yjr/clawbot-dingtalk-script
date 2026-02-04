import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { realpathSync } from "node:fs";
import { which } from "./which.js";
import { run, runCapture } from "./exec.js";

export async function resolveOpenclawBin(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  return which("openclaw", env);
}

export async function readPackageVersionFromPath(pkgDir: string): Promise<string | null> {
  try {
    const p = path.join(pkgDir, "package.json");
    const data = await fs.readFile(p, "utf8");
    const json = JSON.parse(data) as { version?: string };
    return json.version ?? null;
  } catch {
    return null;
  }
}

export async function getNpmGlobalRoot(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const r = await runCapture("npm", ["root", "-g"], { env });
  if (r.exitCode !== 0) return null;
  const p = r.stdout.trim();
  return p ? p : null;
}

export async function getInstalledNpmPackageVersion(pkgName: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const root = await getNpmGlobalRoot(env);
  if (!root) return null;
  return readPackageVersionFromPath(path.join(root, pkgName));
}

export async function getInstalledPluginVersion(pkgName: string, env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const extDir = path.join(os.homedir(), ".openclaw", "extensions", pkgName, "package.json");
  try {
    const data = await fs.readFile(extDir, "utf8");
    const json = JSON.parse(data) as { version?: string };
    if (json.version) return json.version;
  } catch {
    // ignore
  }
  return getInstalledNpmPackageVersion(pkgName, env);
}

export async function resolveInstalledPackageVersionFromBin(
  binPath: string,
  pkgName: string,
): Promise<string | null> {
  try {
    const real = realpathSync(binPath);
    const marker = `/node_modules/${pkgName}/`;
    const idx = real.indexOf(marker);
    if (idx === -1) return null;
    const pkgDir = real.slice(0, idx + marker.length - 1);
    return readPackageVersionFromPath(pkgDir);
  } catch {
    return null;
  }
}

export async function resolveOpenclawVersion(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const bin = await resolveOpenclawBin(env);
  if (bin) {
    const version = await resolveInstalledPackageVersionFromBin(bin, "openclaw");
    if (version) return version;
  }
  const npmVersion = await getInstalledNpmPackageVersion("openclaw", env);
  if (npmVersion) return npmVersion;
  return getInstalledNpmPackageVersion("clawdbot", env);
}

export function resolveWorkspaceDir(env: NodeJS.ProcessEnv = process.env): string {
  const profile = env.CLAWDBOT_PROFILE ?? "default";
  if (profile !== "default") return path.join(os.homedir(), `clawd-${profile}`);
  return path.join(os.homedir(), "clawd");
}

export async function runDoctor(env: NodeJS.ProcessEnv, verbose = false): Promise<boolean> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return false;
  const code = await run(bin, ["doctor", "--non-interactive", "--fix"], { env, stdio: verbose ? "inherit" : "pipe" });
  return code === 0;
}

export async function runOnboard(env: NodeJS.ProcessEnv, verbose = false): Promise<boolean> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return false;
  const code = await run(bin, ["onboard"], { env, stdio: verbose ? "inherit" : "pipe" });
  return code === 0;
}

export async function runSetup(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["setup"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runConfigSet(env: NodeJS.ProcessEnv, key: string, value: string, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["config", "set", key, value], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runGatewayInstall(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["gateway", "install"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runGatewayStart(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["gateway", "start"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runGatewayStop(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["gateway", "stop"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runGatewayRestart(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return;
  await run(bin, ["gateway", "restart"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function runGatewayStatus(env: NodeJS.ProcessEnv): Promise<any | null> {
  const bin = await resolveOpenclawBin(env);
  if (!bin) return null;
  const r = await runCapture(bin, ["gateway", "status", "--json"], { env });
  if (r.exitCode !== 0) return null;
  try {
    return JSON.parse(r.stdout.trim());
  } catch {
    return null;
  }
}

export async function isGatewayDaemonLoaded(env: NodeJS.ProcessEnv): Promise<boolean> {
  const status = await runGatewayStatus(env);
  return Boolean(status?.service?.loaded);
}
