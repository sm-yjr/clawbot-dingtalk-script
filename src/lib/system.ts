import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { run, runCapture } from "./exec.js";
import { which } from "./which.js";
import { downloadToFile } from "./download.js";
import type { Logger } from "./logging.js";
import { githubUrl } from "./mirrors.js";

export interface SystemContext {
  env: NodeJS.ProcessEnv;
  os: "macos" | "linux";
  logger: Logger;
  verbose: boolean;
  useCnMirror: boolean;
}

function isRoot(): boolean {
  if (typeof process.getuid !== "function") return false;
  return process.getuid() === 0;
}

async function requireSudo(ctx: SystemContext): Promise<boolean> {
  if (ctx.os !== "linux") return true;
  if (isRoot()) return true;
  const sudo = await which("sudo", ctx.env);
  if (!sudo) return false;
  return true;
}

async function maybeSudo(cmd: string, args: string[], ctx: SystemContext): Promise<number> {
  if (ctx.os !== "linux") return run(cmd, args, { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
  if (isRoot()) return run(cmd, args, { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
  return run("sudo", [cmd, ...args], { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
}

export async function ensureHomebrew(ctx: SystemContext): Promise<boolean> {
  if (ctx.os !== "macos") return true;
  const brew = await which("brew", ctx.env);
  if (brew) return true;

  ctx.logger.info("Homebrew not found; installing");
  const url = ctx.useCnMirror
    ? "https://mirrors.tuna.tsinghua.edu.cn/git/homebrew/install/raw/HEAD/install.sh"
    : "https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh";
  const tmp = path.join(os.tmpdir(), `brew-install-${Date.now()}.sh`);
  try {
    await downloadToFile(url, tmp, 15000);
    const code = await run("/bin/bash", [tmp], { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
    if (code !== 0) return false;
  } finally {
    try {
      await fs.rm(tmp, { force: true });
    } catch {
      // ignore
    }
  }

  // Add brew to PATH
  if (existsSync("/opt/homebrew/bin/brew")) {
    ctx.env.PATH = `/opt/homebrew/bin:${ctx.env.PATH ?? ""}`;
  } else if (existsSync("/usr/local/bin/brew")) {
    ctx.env.PATH = `/usr/local/bin:${ctx.env.PATH ?? ""}`;
  }
  return Boolean(await which("brew", ctx.env));
}

export async function checkGit(ctx: SystemContext): Promise<boolean> {
  return Boolean(await which("git", ctx.env));
}

export async function installGit(ctx: SystemContext): Promise<boolean> {
  if (ctx.os === "macos") {
    if (!(await ensureHomebrew(ctx))) return false;
    const code = await run("brew", ["install", "git"], { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
    return code === 0;
  }
  if (!(await requireSudo(ctx))) return false;

  if (await which("apt-get", ctx.env)) {
    await maybeSudo("apt-get", ["update", "-y"], ctx);
    const code = await maybeSudo("apt-get", ["install", "-y", "git"], ctx);
    return code === 0;
  }
  if (await which("dnf", ctx.env)) {
    return (await maybeSudo("dnf", ["install", "-y", "git"], ctx)) === 0;
  }
  if (await which("yum", ctx.env)) {
    return (await maybeSudo("yum", ["install", "-y", "git"], ctx)) === 0;
  }
  if (await which("apk", ctx.env)) {
    return (await maybeSudo("apk", ["add", "--no-cache", "git"], ctx)) === 0;
  }
  return false;
}

export async function checkCmake(ctx: SystemContext): Promise<boolean> {
  return Boolean(await which("cmake", ctx.env));
}

export async function installCmake(ctx: SystemContext): Promise<boolean> {
  if (ctx.os === "macos") {
    if (!(await ensureHomebrew(ctx))) return false;
    return (await run("brew", ["install", "cmake"], { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" })) === 0;
  }
  if (!(await requireSudo(ctx))) return false;
  if (await which("apt-get", ctx.env)) {
    await maybeSudo("apt-get", ["update", "-y"], ctx);
    return (
      (await maybeSudo("apt-get", ["install", "-y", "cmake", "build-essential"], ctx)) === 0
    );
  }
  if (await which("dnf", ctx.env)) {
    return (await maybeSudo("dnf", ["install", "-y", "cmake", "gcc-c++", "make"], ctx)) === 0;
  }
  if (await which("yum", ctx.env)) {
    return (await maybeSudo("yum", ["install", "-y", "cmake", "gcc-c++", "make"], ctx)) === 0;
  }
  if (await which("apk", ctx.env)) {
    return (await maybeSudo("apk", ["add", "--no-cache", "cmake", "build-base"], ctx)) === 0;
  }
  return false;
}

export async function checkChromium(ctx: SystemContext): Promise<boolean> {
  const cmds = ["chromium", "chromium-browser", "google-chrome", "google-chrome-stable"];
  for (const c of cmds) {
    if (await which(c, ctx.env)) return true;
  }
  if (ctx.os === "macos") {
    if (existsSync("/Applications/Google Chrome.app") || existsSync("/Applications/Chromium.app")) return true;
  }
  return false;
}

export async function installChromium(ctx: SystemContext): Promise<boolean> {
  if (ctx.os === "macos") {
    if (!(await ensureHomebrew(ctx))) return false;
    const code = await run("brew", ["install", "--cask", "chromium"], {
      env: ctx.env,
      stdio: ctx.verbose ? "inherit" : "pipe",
    });
    if (code === 0) return true;
    return (await run("brew", ["install", "--cask", "google-chrome"], { env: ctx.env })) === 0;
  }
  if (!(await requireSudo(ctx))) return false;

  if (await which("apt-get", ctx.env)) {
    const arch = os.arch();
    if (arch === "arm64" || arch === "aarch64") {
      await maybeSudo("apt-get", ["update", "-y"], ctx);
      return (
        (await maybeSudo("apt-get", ["install", "-y", "chromium"], ctx)) === 0 ||
        (await maybeSudo("apt-get", ["install", "-y", "chromium-browser"], ctx)) === 0
      );
    }

    const deb = path.join(os.tmpdir(), `google-chrome-${Date.now()}.deb`);
    const url = "https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb";
    try {
      await downloadToFile(url, deb, 15000);
      const code = await maybeSudo("apt-get", ["install", "-y", deb], ctx);
      if (code === 0) return true;
      await maybeSudo("apt-get", ["install", "-y", "-f"], ctx);
      return (await maybeSudo("apt-get", ["install", "-y", deb], ctx)) === 0;
    } catch {
      await maybeSudo("apt-get", ["update", "-y"], ctx);
      return (
        (await maybeSudo("apt-get", ["install", "-y", "chromium"], ctx)) === 0 ||
        (await maybeSudo("apt-get", ["install", "-y", "chromium-browser"], ctx)) === 0
      );
    } finally {
      try {
        await fs.rm(deb, { force: true });
      } catch {
        // ignore
      }
    }
  }

  if (await which("dnf", ctx.env)) {
    return (await maybeSudo("dnf", ["install", "-y", "chromium"], ctx)) === 0;
  }
  if (await which("yum", ctx.env)) {
    return (await maybeSudo("yum", ["install", "-y", "chromium"], ctx)) === 0;
  }
  if (await which("apk", ctx.env)) {
    return (await maybeSudo("apk", ["add", "--no-cache", "chromium"], ctx)) === 0;
  }
  return false;
}

export async function checkFileTools(ctx: SystemContext): Promise<boolean> {
  return Boolean((await which("pdftotext", ctx.env)) && (await which("pandoc", ctx.env)));
}

export async function installFileTools(ctx: SystemContext): Promise<boolean> {
  if (ctx.os === "macos") {
    if (!(await ensureHomebrew(ctx))) return false;
    return (
      (await run("brew", ["install", "poppler", "pandoc", "catdoc"], {
        env: ctx.env,
        stdio: ctx.verbose ? "inherit" : "pipe",
      })) === 0
    );
  }
  if (!(await requireSudo(ctx))) return false;
  if (await which("apt-get", ctx.env)) {
    return (
      (await maybeSudo("apt-get", ["install", "-y", "poppler-utils", "pandoc", "catdoc"], ctx)) === 0
    );
  }
  if (await which("dnf", ctx.env)) {
    return (await maybeSudo("dnf", ["install", "-y", "poppler-utils", "pandoc", "catdoc"], ctx)) === 0;
  }
  if (await which("yum", ctx.env)) {
    return (await maybeSudo("yum", ["install", "-y", "poppler-utils", "pandoc", "catdoc"], ctx)) === 0;
  }
  if (await which("apk", ctx.env)) {
    // Alpine packages may differ; best-effort.
    return (await maybeSudo("apk", ["add", "--no-cache", "poppler-utils", "pandoc", "catdoc"], ctx)) === 0;
  }
  return false;
}

export async function checkPython312(ctx: SystemContext): Promise<boolean> {
  const python = (await which("python3", ctx.env)) ?? (await which("python", ctx.env));
  if (!python) return false;
  const res = await runCapture(python, ["-c", "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"], {
    env: ctx.env,
  });
  if (res.exitCode !== 0) return false;
  const [major, minor] = res.stdout.trim().split(".");
  return Number(major) >= 3 && Number(minor) >= 12;
}

export async function installPython312(ctx: SystemContext): Promise<boolean> {
  if (ctx.os === "macos") {
    if (!(await ensureHomebrew(ctx))) return false;
    const code = await run("brew", ["install", "python@3.12"], { env: ctx.env, stdio: ctx.verbose ? "inherit" : "pipe" });
    if (code === 0) {
      await run("brew", ["link", "python@3.12", "--overwrite", "--force"], { env: ctx.env });
      return true;
    }
    return false;
  }

  if (!(await requireSudo(ctx))) return false;
  if (await which("apt-get", ctx.env)) {
    await maybeSudo("apt-get", ["update", "-y"], ctx);
    if (
      (await maybeSudo("apt-get", ["install", "-y", "python3.12", "python3.12-venv", "python3-pip"], ctx)) === 0
    ) {
      return true;
    }
    // Try deadsnakes PPA for older Ubuntu (best-effort)
    if (await which("add-apt-repository", ctx.env)) {
      const ppaOk = (await maybeSudo("add-apt-repository", ["-y", "ppa:deadsnakes/ppa"], ctx)) === 0;
      if (ppaOk) {
        await maybeSudo("apt-get", ["update", "-y"], ctx);
        if ((await maybeSudo("apt-get", ["install", "-y", "python3.12", "python3.12-venv"], ctx)) === 0) return true;
      }
    }
    // Fallback: system python3 (may be < 3.12)
    return (await maybeSudo("apt-get", ["install", "-y", "python3", "python3-venv", "python3-pip"], ctx)) === 0;
  }
  if (await which("dnf", ctx.env)) {
    if ((await maybeSudo("dnf", ["install", "-y", "python3.12", "python3.12-pip"], ctx)) === 0) return true;
    return (await maybeSudo("dnf", ["install", "-y", "python3", "python3-pip"], ctx)) === 0;
  }
  if (await which("yum", ctx.env)) {
    return (await maybeSudo("yum", ["install", "-y", "python3", "python3-pip"], ctx)) === 0;
  }
  if (await which("apk", ctx.env)) {
    return (await maybeSudo("apk", ["add", "--no-cache", "python3", "py3-pip"], ctx)) === 0;
  }
  return false;
}

export function withGithubMirror(url: string, useCnMirror: boolean): string {
  return githubUrl(url, useCnMirror);
}
