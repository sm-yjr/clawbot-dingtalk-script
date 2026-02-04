import { confirm, intro, note, outro, select, spinner } from "@clack/prompts";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandContext } from "../lib/context.js";
import { configExists, migrateBrowserControlUrl } from "../lib/config.js";
import { looksLikePermissionError, run } from "../lib/exec.js";
import { detectOpenclawCheckout, installFromGit } from "../lib/git.js";
import {
  cleanupNpmClawdbotPaths,
  clearNpmCache,
  ensureOpenclawBinLink,
  ensureUserBinSymlink,
  fixNpmPermissions,
  npmGlobalBinDir,
  npmInstallGlobal,
  npmInstallGlobalWithSudo,
  npmInstallWithUserPrefix,
  warnPathMissingDir,
} from "../lib/npm.js";
import {
  isGatewayDaemonLoaded,
  resolveOpenclawBin,
  resolveOpenclawVersion,
  resolveWorkspaceDir,
  runConfigSet,
  runDoctor,
  runGatewayInstall,
  runOnboard,
  runSetup,
} from "../lib/openclaw.js";
import { isPromptable } from "../lib/platform.js";
import {
  checkChromium,
  checkCmake,
  checkFileTools,
  checkGit,
  checkPython312,
  installChromium,
  installCmake,
  installFileTools,
  installGit,
  installPython312,
} from "../lib/system.js";

function resolvePkgSpec(version: string, beta: boolean): string {
  if (beta) return "openclaw@beta";
  if (!version || version === "latest") return "openclaw@latest";
  if (version.startsWith("openclaw@")) return version;
  return `openclaw@${version}`;
}

function pickMessage(list: string[]): string {
  return list[Math.floor(Math.random() * list.length)] ?? "";
}

function printSummary(installMethod: string, gitDir?: string) {
  const lines = [
    `安装方式: ${installMethod}`,
    installMethod === "git" && gitDir ? `源码目录: ${gitDir}` : undefined,
    installMethod === "git" ? "Wrapper: ~/.local/bin/openclaw" : undefined,
  ].filter(Boolean);
  note(lines.join("\n"), "安装摘要");
}

async function installOpenclawNpm(ctx: CommandContext, spec: string): Promise<boolean> {
  const { env, args } = ctx;
  const options = {
    env,
    loglevel: args.npmLogLevel,
    verbose: args.verbose,
    legacyPeerDeps: args.npmLegacyPeerDeps,
  };

  const attempt = async () => {
    const res = await npmInstallGlobal(spec, options);
    return res;
  };

  let res = await attempt();
  if (!res.ok) {
    await cleanupNpmClawdbotPaths(env);
    res = await attempt();
  }

  if (res.ok) {
    await ensureOpenclawBinLink(env);
    return true;
  }

  const msg = res.message ?? "";
  if (looksLikePermissionError(msg)) {
    if (ctx.os === "linux" && isPromptable(args.noPrompt)) {
      const useSudo = await confirm({ message: "检测到权限不足，是否使用 sudo 进行全局安装？", initialValue: true });
      if (useSudo) {
        const sudoRes = await npmInstallGlobalWithSudo(spec, options);
        if (sudoRes.ok) return true;
      }
    }

    const userRes = await npmInstallWithUserPrefix(spec, options);
    if (userRes.ok && userRes.usedPrefix) {
      const link = await ensureUserBinSymlink(`${userRes.usedPrefix}/bin/openclaw`, "openclaw");
      if (link) ctx.logger.info(`Created symlink: ${link}`);
      return true;
    }
  }

  return false;
}

async function runBootstrapOnboardingIfNeeded(ctx: CommandContext): Promise<void> {
  if (ctx.args.noOnboard) return;
  const workspace = resolveWorkspaceDir(ctx.env);
  const bootstrap = path.join(workspace, "BOOTSTRAP.md");
  try {
    await fs.access(bootstrap);
  } catch {
    return;
  }
  if (!isPromptable(ctx.args.noPrompt)) {
    note(`发现 ${bootstrap}，但当前不可交互，已跳过。`, "提示");
    return;
  }
  const ok = await runOnboard(ctx.env, ctx.args.verbose);
  if (!ok) {
    note("Onboard 执行失败，可稍后运行: openclaw onboard", "提示");
  }
}

async function upgradePostSteps(ctx: CommandContext): Promise<void> {
  if (!isPromptable(ctx.args.noPrompt)) {
    note("当前不可交互，跳过 doctor。", "提示");
    return;
  }
  await runSetup(ctx.env, ctx.args.verbose);
  await runConfigSet(ctx.env, "gateway.mode", "local", ctx.args.verbose);
  await runGatewayInstall(ctx.env, ctx.args.verbose);
  const doctorOk = await runDoctor({ ...ctx.env, CLAWDBOT_UPDATE_IN_PROGRESS: "1" }, ctx.args.verbose);
  if (doctorOk) {
    const claw = await resolveOpenclawBin(ctx.env);
    if (claw) {
      await run(claw, ["plugins", "update", "--all"], {
        env: { ...ctx.env, CLAWDBOT_UPDATE_IN_PROGRESS: "1" },
        stdio: ctx.args.verbose ? "inherit" : "pipe",
      });
    }
  }
}

export async function runInstall(ctx: CommandContext): Promise<number> {
  const { args, env } = ctx;
  intro("🦀 Openclaw 安装");

  ctx.logger.info("=== Starting install flow ===");

  const sysCtx = { env, os: ctx.os, logger: ctx.logger, verbose: args.verbose, useCnMirror: ctx.mirrors.enabled } as const;

  const detectedCheckout = await detectOpenclawCheckout(process.cwd());
  if (!args.installMethodExplicit && detectedCheckout && isPromptable(args.noPrompt)) {
    const choice = await select({
      message: `检测到源码目录：${detectedCheckout}，请选择安装方式`,
      options: [
        { value: "git", label: "使用当前源码（git）" },
        { value: "npm", label: "使用 npm 全局安装" },
      ],
    });
    if (choice === "git") args.installMethod = "git";
  }

  if (args.dryRun) {
    note(
      [
        `Install method: ${args.installMethod}`,
        `CN mirrors: ${ctx.mirrors.enabled ? "on" : "off"} (${ctx.mirrors.reason})`,
        detectedCheckout ? `Detected checkout: ${detectedCheckout}` : undefined,
        args.installMethod === "git" ? `Git dir: ${args.gitDir}` : undefined,
        args.installMethod === "git" ? `Git update: ${args.gitUpdate ? "on" : "off"}` : undefined,
      ]
        .filter(Boolean)
        .join("\n"),
      "Dry run",
    );
    outro("Dry run 完成（未做任何修改）");
    return 0;
  }

  await clearNpmCache(env, args.verbose);
  await migrateBrowserControlUrl();

  const isUpgrade = Boolean(await resolveOpenclawVersion(env));

  if (args.installMethod === "git") {
    // remove npm global install when switching to git
    await run("npm", ["uninstall", "-g", "openclaw", "clawdbot"], { env, stdio: args.verbose ? "inherit" : "pipe" });

    // Ensure build dependencies for source installs
    if (!(await checkGit(sysCtx))) {
      await installGit(sysCtx);
    }
    if (!(await checkCmake(sysCtx))) {
      await installCmake(sysCtx);
    }

    const repoDir = detectedCheckout ?? args.gitDir;
    const s = spinner();
    s.start("安装 Openclaw（git）...");
    const ok = await installFromGit({
      env,
      repoDir,
      update: args.gitUpdate,
      useCnMirror: ctx.mirrors.enabled,
      logger: ctx.logger,
      verbose: args.verbose,
    });
    s.stop(ok ? "Openclaw 已安装（git）" : "Openclaw git 安装失败");
    if (!ok) {
      outro("❌ 安装失败");
      return 1;
    }
  } else {
    // remove git wrapper if switching to npm
    await fs.rm(path.join(os.homedir(), ".local", "bin", "openclaw"), { force: true }).catch(() => {});

    if (!(await checkGit(sysCtx))) {
      await installGit(sysCtx);
    }
    if (!(await checkCmake(sysCtx))) {
      await installCmake(sysCtx);
    }

    await fixNpmPermissions(env);

    const spec = resolvePkgSpec(args.openclawVersion, args.beta);
    const s = spinner();
    s.start(`安装 Openclaw (${spec})...`);
    const ok = await installOpenclawNpm(ctx, spec);
    if (!ok) {
      s.stop("Openclaw 安装失败");
      outro("❌ 安装失败");
      return 1;
    }
    s.stop("Openclaw 已安装");

    // Fallback to @next if latest install didn't expose binary
    const bin = await resolveOpenclawBin(env);
    if (!bin && spec === "openclaw@latest") {
      await cleanupNpmClawdbotPaths(env);
      await installOpenclawNpm(ctx, "openclaw@next");
    }
  }

  if (!(await checkChromium(sysCtx))) {
    await installChromium(sysCtx);
  }

  if (args.installFileTools) {
    if (!(await checkFileTools(sysCtx))) {
      await installFileTools(sysCtx);
    }
  }

  if (args.installPython) {
    if (!(await checkPython312(sysCtx))) {
      await installPython312(sysCtx);
    }
  }

  if (args.installMethod === "npm") {
    const npmBin = await npmGlobalBinDir(env);
    const warning = warnPathMissingDir(npmBin, "npm global bin dir", ctx.originalPath);
    if (warning) note(warning, "PATH 提示");
  } else {
    const warning = warnPathMissingDir(path.join(os.homedir(), ".local", "bin"), "user-local bin dir (~/.local/bin)", ctx.originalPath);
    if (warning) note(warning, "PATH 提示");
  }

  await runBootstrapOnboardingIfNeeded(ctx);

  const installedVersion = await resolveOpenclawVersion(env);
  outro(installedVersion ? `✅ Openclaw 安装完成 (${installedVersion})` : "✅ Openclaw 安装完成");

  if (isUpgrade) {
    await upgradePostSteps(ctx);
    if (!(await configExists()) && !args.noOnboard && isPromptable(args.noPrompt)) {
      note("未检测到配置文件，启动配置向导...", "提示");
      // Lazy import to avoid cycle
      const { runConfigure } = await import("./configure.js");
      await runConfigure(ctx);
    }
  } else if (!args.noOnboard && isPromptable(args.noPrompt)) {
    const { runConfigure } = await import("./configure.js");
    await runConfigure(ctx);
  }

  if (!isUpgrade) {
    printSummary(args.installMethod, detectedCheckout ?? (args.installMethod === "git" ? args.gitDir : undefined));
  }

  const completionMessages = [
    "Ahh nice, I like it here. Got any snacks?",
    "Home sweet home. Let’s build something great.",
    "Installation complete. Ready when you are.",
    "All done! Time to automate your life.",
    "The lobster has landed. 🦞",
  ];
  const updateMessages = [
    "Update complete. The lobster has molted.",
    "Fresh code, same lobster.",
    "Upgraded! Now with extra sass.",
    "Update done. Ready to go.",
    "Reborn from npm. 🦞",
  ];
  // eslint-disable-next-line no-console
  console.log(`\n${pickMessage(isUpgrade ? updateMessages : completionMessages)}\n`);

  if (await isGatewayDaemonLoaded(env)) {
    note("检测到 Gateway 运行中，可重启: openclaw gateway restart", "提示");
  }

  return 0;
}
