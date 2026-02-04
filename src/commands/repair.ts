import { intro, note, outro, select, spinner } from "@clack/prompts";
import type { CommandContext } from "../lib/context.js";
import { migrateBrowserControlUrl } from "../lib/config.js";
import { clearNpmCache, cleanupNpmClawdbotPaths, fixNpmPermissions, npmInstallGlobal } from "../lib/npm.js";
import {
  resolveOpenclawBin,
  runDoctor,
  runGatewayInstall,
  runGatewayStart,
  runGatewayStop,
} from "../lib/openclaw.js";
import { isPromptable } from "../lib/platform.js";

async function runDoctorRepair(ctx: CommandContext): Promise<void> {
  const bin = await resolveOpenclawBin(ctx.env);
  if (!bin) {
    note("Openclaw 未安装", "提示");
    return;
  }
  await migrateBrowserControlUrl();
  const s = spinner();
  s.start("运行诊断...");
  await runDoctor(ctx.env, ctx.args.verbose);
  s.stop("诊断完成");
}

async function repairNpmPermissions(ctx: CommandContext): Promise<void> {
  const s = spinner();
  s.start("修复 npm 权限...");
  await fixNpmPermissions(ctx.env);
  s.stop("npm 权限已修复");
}

async function repairReinstallOpenclaw(ctx: CommandContext): Promise<void> {
  const s = spinner();
  s.start("重新安装 Openclaw...");
  await cleanupNpmClawdbotPaths(ctx.env);
  await npmInstallGlobal("openclaw@latest", {
    env: ctx.env,
    loglevel: ctx.args.npmLogLevel,
    verbose: ctx.args.verbose,
    legacyPeerDeps: ctx.args.npmLegacyPeerDeps,
  });
  s.stop("Openclaw 已重新安装");
}

async function repairClearCache(ctx: CommandContext): Promise<void> {
  const s = spinner();
  s.start("清理 npm 缓存...");
  await clearNpmCache(ctx.env, ctx.args.verbose);
  s.stop("缓存已清理");
}

async function repairResetGateway(ctx: CommandContext): Promise<void> {
  const bin = await resolveOpenclawBin(ctx.env);
  if (!bin) {
    note("Openclaw 未安装", "提示");
    return;
  }
  const s = spinner();
  s.start("重置 Gateway...");
  await runGatewayStop(ctx.env, ctx.args.verbose);
  await runGatewayInstall(ctx.env, ctx.args.verbose);
  await runGatewayStart(ctx.env, ctx.args.verbose);
  s.stop("Gateway 已重置");
}

export async function runRepair(ctx: CommandContext): Promise<number> {
  intro("🔧 Openclaw 修复");
  ctx.logger.info("=== Starting repair flow ===");

  if (!isPromptable(ctx.args.noPrompt)) {
    await runDoctorRepair(ctx);
    outro("修复完成");
    return 0;
  }

  while (true) {
    const choice = await select({
      message: "选择修复操作",
      options: [
        { value: "doctor", label: "运行诊断 (doctor)" },
        { value: "npm-perm", label: "修复 npm 权限" },
        { value: "reinstall", label: "重新安装 Openclaw" },
        { value: "cache", label: "清理 npm 缓存" },
        { value: "gateway", label: "重置 Gateway" },
        { value: "exit", label: "返回主菜单" },
      ],
    });

    if (choice === "exit") {
      outro("完成");
      return 0;
    }

    if (choice === "doctor") await runDoctorRepair(ctx);
    else if (choice === "npm-perm") await repairNpmPermissions(ctx);
    else if (choice === "reinstall") await repairReinstallOpenclaw(ctx);
    else if (choice === "cache") await repairClearCache(ctx);
    else if (choice === "gateway") await repairResetGateway(ctx);
  }
}
