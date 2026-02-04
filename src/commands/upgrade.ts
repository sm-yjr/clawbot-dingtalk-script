import { confirm, intro, note, outro, spinner } from "@clack/prompts";
import type { CommandContext } from "../lib/context.js";
import { migrateBrowserControlUrl } from "../lib/config.js";
import { run } from "../lib/exec.js";
import { getLatestVersion, npmInstallGlobal, clearNpmCache } from "../lib/npm.js";
import {
  isGatewayDaemonLoaded,
  resolveOpenclawBin,
  resolveOpenclawVersion,
  runConfigSet,
  runDoctor,
  runGatewayInstall,
  runGatewayRestart,
  runSetup,
} from "../lib/openclaw.js";
import { isPromptable } from "../lib/platform.js";

async function upgradeCore(ctx: CommandContext): Promise<boolean> {
  const current = await resolveOpenclawVersion(ctx.env);
  const latest = await getLatestVersion("openclaw", "latest", ctx.env);

  if (current && latest && current === latest) {
    note(`Openclaw 已是最新版本 (${current})`, "提示");
    return true;
  }

  const s = ctx.args.verbose ? null : spinner();
  s?.start(`升级 Openclaw${current && latest ? `: ${current} → ${latest}` : ""}`);
  const res = await npmInstallGlobal("openclaw@latest", {
    env: ctx.env,
    loglevel: ctx.args.npmLogLevel,
    verbose: ctx.args.verbose,
    legacyPeerDeps: ctx.args.npmLegacyPeerDeps,
  });
  s?.stop(res.ok ? "Openclaw 已升级" : "Openclaw 升级失败");
  if (!res.ok) {
    note(res.message ?? "npm 升级失败", "错误输出");
    return false;
  }

  // Post-upgrade maintenance
  if (isPromptable(ctx.args.noPrompt)) {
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

  return true;
}

async function upgradePlugins(ctx: CommandContext): Promise<void> {
  const claw = await resolveOpenclawBin(ctx.env);
  const s = ctx.args.verbose ? null : spinner();
  s?.start("升级渠道插件...");
  if (claw) {
    await run(claw, ["plugins", "update", "--all"], {
      env: ctx.env,
      stdio: ctx.args.verbose ? "inherit" : "pipe",
    });
    s?.stop("渠道插件已升级");
    return;
  }
  const res = await npmInstallGlobal("clawdbot-dingtalk@latest", {
    env: ctx.env,
    loglevel: ctx.args.npmLogLevel,
    verbose: ctx.args.verbose,
    legacyPeerDeps: ctx.args.npmLegacyPeerDeps,
  });
  s?.stop(res.ok ? "渠道插件已升级" : "渠道插件升级失败（已忽略）");
}

export async function runUpgrade(ctx: CommandContext): Promise<number> {
  const { args } = ctx;
  intro("🦀 Openclaw 升级");
  ctx.logger.info("=== Starting upgrade flow ===");

  await clearNpmCache(ctx.env, args.verbose);
  await migrateBrowserControlUrl();

  if (args.dryRun) {
    note("将执行: npm install -g openclaw@latest", "Dry run");
    outro("Dry run 完成（未做任何修改）");
    return 0;
  }

  if (args.upgradeTarget === "core") {
    const ok = await upgradeCore(ctx);
    if (!ok) {
      outro("❌ 升级失败");
      return 1;
    }
  } else if (args.upgradeTarget === "plugins") {
    await upgradePlugins(ctx);
  } else {
    const ok = await upgradeCore(ctx);
    if (!ok) {
      outro("❌ 升级失败");
      return 1;
    }
    await upgradePlugins(ctx);
  }

  if (await isGatewayDaemonLoaded(ctx.env)) {
    if (isPromptable(args.noPrompt)) {
      const restart = await confirm({ message: "检测到 Gateway 正在运行，是否重启？", initialValue: true });
      if (restart) {
        await runGatewayRestart(ctx.env, args.verbose);
      }
    } else {
      note("Gateway 正在运行，请手动重启: openclaw gateway restart", "提示");
    }
  }

  if (isPromptable(args.noPrompt)) {
    const { configExists } = await import("../lib/config.js");
    if (!(await configExists()) && !args.noOnboard) {
      note("未检测到配置文件，启动配置向导...", "提示");
      const { runConfigure } = await import("./configure.js");
      await runConfigure(ctx);
    }
  }

  outro("✅ 升级完成");
  return 0;
}
