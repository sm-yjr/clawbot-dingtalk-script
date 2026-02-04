import { confirm, intro, note, outro, spinner } from "@clack/prompts";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CommandContext } from "../lib/context.js";
import { run, runCapture } from "../lib/exec.js";
import { resolveOpenclawBin, resolveOpenclawVersion } from "../lib/openclaw.js";
import { which } from "../lib/which.js";

async function cleanupServiceFiles(): Promise<void> {
  const systemd = path.join(os.homedir(), ".config", "systemd", "user", "openclaw-gateway.service");
  const launchd = path.join(os.homedir(), "Library", "LaunchAgents", "com.moltbot.gateway.plist");
  if (await fileExists(systemd)) {
    await run("systemctl", ["--user", "disable", "openclaw-gateway.service"]);
    await fs.rm(systemd, { force: true });
    await run("systemctl", ["--user", "daemon-reload"]);
  }
  if (await fileExists(launchd)) {
    await run("launchctl", ["unload", launchd]);
    await fs.rm(launchd, { force: true });
  }
}

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function runUninstall(ctx: CommandContext): Promise<number> {
  const { args, env } = ctx;
  intro("🧹 卸载 Openclaw");
  ctx.logger.info("=== Starting uninstall flow ===");

  const installed = await resolveOpenclawVersion(env);
  if (!installed) {
    note("Openclaw 未安装，无需卸载。", "提示");
    outro("完成");
    return 0;
  }

  if (!args.noPrompt) {
    const msg = args.uninstallPurge
      ? "确定要完全卸载 Openclaw（包括所有配置和数据）吗？"
      : "确定要卸载 Openclaw 吗？";
    const sure = await confirm({ message: msg, initialValue: false });
    if (!sure) {
      outro("已取消");
      return 0;
    }
  }

  if (args.dryRun) {
    note("将执行: openclaw uninstall --all --yes + npm/pnpm uninstall", "Dry run");
    if (args.uninstallPurge) note("将删除: ~/.openclaw 与 ~/clawd", "Dry run");
    outro("Dry run 完成（未做任何修改）");
    return 0;
  }

  const claw = await resolveOpenclawBin(env);
  if (claw) {
    const s = spinner();
    s.start("停止 Gateway 服务...");
    await run(claw, ["gateway", "stop"], { env });
    s.stop("Gateway 服务已停止");

    const s2 = spinner();
    s2.start("卸载 Openclaw 组件...");
    await run(claw, ["uninstall", "--all", "--yes"], { env });
    s2.stop("组件已卸载");
  }

  const s3 = spinner();
  s3.start("卸载 npm/pnpm 全局包...");
  await run("npm", ["uninstall", "-g", "openclaw", "clawdbot", "clawdbot-dingtalk", "--no-fund", "--no-audit"], { env });
  if (await which("pnpm", env)) {
    await run("pnpm", ["remove", "-g", "openclaw", "clawdbot", "clawdbot-dingtalk"], { env });
    const pnpmBin = await runCapture("pnpm", ["bin", "-g"], { env }).then((r) => (r.exitCode === 0 ? r.stdout.trim() : ""));
    if (pnpmBin) {
      await fs.rm(path.join(pnpmBin, "openclaw"), { force: true }).catch(() => {});
      await fs.rm(path.join(pnpmBin, "clawdbot"), { force: true }).catch(() => {});
    }
  }
  s3.stop("npm/pnpm 包已卸载");

  if (args.uninstallPurge) {
    const s4 = spinner();
    s4.start("清理所有 Openclaw 数据...");
    await fs.rm(path.join(os.homedir(), ".openclaw"), { recursive: true, force: true });
    await fs.rm(path.join(os.homedir(), "clawd"), { recursive: true, force: true });
    s4.stop("数据已清理");
  } else if (!args.uninstallKeepConfig) {
    const s4 = spinner();
    s4.start("清理工作区数据...");
    await fs.rm(path.join(os.homedir(), "clawd"), { recursive: true, force: true });
    s4.stop("工作区已清理");
  }

  await cleanupServiceFiles();
  await fs.rm(path.join(os.homedir(), ".local", "bin", "openclaw"), { force: true }).catch(() => {});

  outro("✅ 卸载完成");
  return 0;
}
