import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { run, runCapture, looksLikePermissionError } from "./exec.js";
import { which } from "./which.js";

export interface NpmInstallOptions {
  env: NodeJS.ProcessEnv;
  loglevel: string;
  verbose: boolean;
  legacyPeerDeps?: boolean;
}

export interface NpmInstallResult {
  ok: boolean;
  usedSudo: boolean;
  usedPrefix?: string;
  message?: string;
}

function baseFlags(loglevel: string, legacyPeerDeps?: boolean): string[] {
  const flags = ["--no-fund", "--no-audit", "--loglevel", loglevel];
  if (legacyPeerDeps) flags.push("--legacy-peer-deps");
  return flags;
}

export async function npmVersion(env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await runCapture("npm", ["-v"], { env });
  if (r.exitCode !== 0) return null;
  return r.stdout.trim() || null;
}

export async function clearNpmCache(env: NodeJS.ProcessEnv, verbose = false): Promise<void> {
  await run("npm", ["cache", "clean", "--force"], { env, stdio: verbose ? "inherit" : "pipe" });
}

export async function npmGlobalBinDir(env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await runCapture("npm", ["prefix", "-g"], { env });
  const prefix = r.exitCode === 0 ? r.stdout.trim() : "";
  if (prefix && prefix.startsWith("/")) return path.join(prefix, "bin");
  const r2 = await runCapture("npm", ["config", "get", "prefix"], { env });
  const prefix2 = r2.exitCode === 0 ? r2.stdout.trim() : "";
  if (prefix2 && prefix2 !== "undefined" && prefix2 !== "null" && prefix2.startsWith("/")) {
    return path.join(prefix2, "bin");
  }
  return null;
}

export function warnPathMissingDir(dir: string | null, label: string, originalPath: string): string | null {
  if (!dir) return null;
  const norm = dir.replace(/\/$/, "");
  if (!norm) return null;
  if (`:${originalPath}:`.includes(`:${norm}:`)) return null;
  return [
    `PATH warning: missing ${label}: ${norm}`,
    `Fix: export PATH="${norm}:$PATH"`,
    `Docs: https://docs.openclaw.ai/install#nodejs--npm-path-sanity`,
  ].join("\n");
}

export async function ensureOpenclawBinLink(env: NodeJS.ProcessEnv): Promise<boolean> {
  const npmRootRes = await runCapture("npm", ["root", "-g"], { env });
  if (npmRootRes.exitCode !== 0) return false;
  const npmRoot = npmRootRes.stdout.trim();
  if (!npmRoot) return false;
  const openclawDir = path.join(npmRoot, "openclaw");
  try {
    await fs.access(openclawDir);
  } catch {
    return false;
  }
  const npmBin = await npmGlobalBinDir(env);
  if (!npmBin) return false;
  await fs.mkdir(npmBin, { recursive: true });
  const link = path.join(npmBin, "openclaw");
  try {
    await fs.symlink(path.join(openclawDir, "dist", "entry.js"), link);
  } catch {
    // ignore
  }
  return true;
}

export async function cleanupNpmClawdbotPaths(env: NodeJS.ProcessEnv): Promise<void> {
  const npmRootRes = await runCapture("npm", ["root", "-g"], { env });
  if (npmRootRes.exitCode === 0) {
    const npmRoot = npmRootRes.stdout.trim();
    if (npmRoot) {
      await fs.rm(path.join(npmRoot, "openclaw"), { recursive: true, force: true });
      await fs.rm(path.join(npmRoot, "clawdbot"), { recursive: true, force: true });
      await fs.rm(path.join(npmRoot, "clawdbot-dingtalk"), { recursive: true, force: true });
    }
  }
}

export async function getLatestVersion(pkg: string, tag = "latest", env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await runCapture("npm", ["view", `${pkg}@${tag}`, "version", "--prefer-online"], { env });
  if (r.exitCode !== 0) return null;
  const v = r.stdout.trim();
  return v || null;
}

export async function getInstalledVersion(pkg: string, env: NodeJS.ProcessEnv): Promise<string | null> {
  const r = await runCapture("npm", ["list", "-g", pkg, "--depth=0"], { env });
  if (r.exitCode !== 0) return null;
  const line = r.stdout.split("\n").find((l) => l.includes(`${pkg}@`));
  if (!line) return null;
  const parts = line.trim().split("@");
  return parts[parts.length - 1] ?? null;
}

export async function fixNpmPermissions(env: NodeJS.ProcessEnv): Promise<boolean> {
  const prefixRes = await runCapture("npm", ["config", "get", "prefix"], { env });
  const prefix = prefixRes.exitCode === 0 ? prefixRes.stdout.trim() : "";
  if (!prefix) return false;
  try {
    await fs.access(prefix);
    await fs.access(path.join(prefix, "lib"));
    return true;
  } catch {
    // fallthrough
  }

  const target = path.join(os.homedir(), ".npm-global");
  await fs.mkdir(target, { recursive: true });
  await run("npm", ["config", "set", "prefix", target], { env });

  const pathLine = 'export PATH="$HOME/.npm-global/bin:$PATH"';
  const shells = [path.join(os.homedir(), ".bashrc"), path.join(os.homedir(), ".zshrc")];
  for (const rc of shells) {
    try {
      const content = await fs.readFile(rc, "utf8").catch(() => "");
      if (!content.includes(".npm-global")) {
        await fs.appendFile(rc, `\n${pathLine}\n`);
      }
    } catch {
      // ignore
    }
  }
  env.PATH = `${target}/bin:${env.PATH ?? ""}`;
  return true;
}

export async function npmInstallGlobal(
  pkgSpec: string,
  options: NpmInstallOptions,
): Promise<NpmInstallResult> {
  const args = ["install", "-g", pkgSpec, ...baseFlags(options.loglevel, options.legacyPeerDeps)];

  if (options.verbose) {
    const code = await run("npm", args, { env: options.env, stdio: "inherit" });
    return { ok: code === 0, usedSudo: false };
  }

  const r = await runCapture("npm", args, { env: options.env });
  if (r.exitCode === 0) return { ok: true, usedSudo: false };

  const combined = `${r.stdout}\n${r.stderr}`;
  if (!looksLikePermissionError(combined)) {
    return { ok: false, usedSudo: false, message: combined.trim() };
  }

  return { ok: false, usedSudo: false, message: combined.trim() };
}

export async function npmInstallGlobalWithSudo(
  pkgSpec: string,
  options: NpmInstallOptions,
): Promise<NpmInstallResult> {
  const args = ["-E", "npm", "install", "-g", pkgSpec, ...baseFlags(options.loglevel, options.legacyPeerDeps)];
  const code = await run("sudo", args, { env: options.env, stdio: options.verbose ? "inherit" : "pipe" });
  return { ok: code === 0, usedSudo: true };
}

export async function npmInstallWithUserPrefix(
  pkgSpec: string,
  options: NpmInstallOptions,
  prefixDir = path.join(os.homedir(), ".npm-global"),
): Promise<NpmInstallResult> {
  const args = ["install", "-g", "--prefix", prefixDir, pkgSpec, ...baseFlags(options.loglevel, options.legacyPeerDeps)];
  const code = await run("npm", args, { env: options.env, stdio: options.verbose ? "inherit" : "pipe" });
  if (code !== 0) return { ok: false, usedSudo: false, usedPrefix: prefixDir };
  return { ok: true, usedSudo: false, usedPrefix: prefixDir };
}

export async function ensureUserBinSymlink(binPath: string, linkName: string): Promise<string | null> {
  const dir = path.join(os.homedir(), ".local", "bin");
  try {
    await fs.mkdir(dir, { recursive: true });
    const linkPath = path.join(dir, linkName);
    try {
      await fs.unlink(linkPath);
    } catch {
      // ignore
    }
    await fs.symlink(binPath, linkPath);
    return linkPath;
  } catch {
    return null;
  }
}
