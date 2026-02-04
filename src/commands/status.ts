import { intro, note, outro } from "@clack/prompts";
import type { CommandContext } from "../lib/context.js";
import { CONFIG_FILE, configExists } from "../lib/config.js";
import { clearNpmCache, getLatestVersion } from "../lib/npm.js";
import { getInstalledPluginVersion, isGatewayDaemonLoaded, resolveOpenclawVersion } from "../lib/openclaw.js";

export async function runStatus(ctx: CommandContext): Promise<number> {
  intro("🦀 Openclaw 状态");
  ctx.logger.info("=== Starting status flow ===");

  await clearNpmCache(ctx.env, ctx.args.verbose);

  const openclawInstalled = await resolveOpenclawVersion(ctx.env);
  const openclawLatest = await getLatestVersion("openclaw", "latest", ctx.env);
  const dingtalkInstalled = await getInstalledPluginVersion("clawdbot-dingtalk", ctx.env);
  const dingtalkLatest = await getLatestVersion("clawdbot-dingtalk", "latest", ctx.env);
  const gatewayRunning = await isGatewayDaemonLoaded(ctx.env);
  const cfg = await configExists();

  const lines: string[] = [];
  lines.push("核心组件");
  if (!openclawInstalled) {
    lines.push("  Openclaw: 未安装");
  } else if (!openclawLatest) {
    lines.push(`  Openclaw: v${openclawInstalled}`);
  } else if (openclawInstalled === openclawLatest) {
    lines.push(`  Openclaw: v${openclawInstalled} (最新)`);
  } else {
    lines.push(`  Openclaw: v${openclawInstalled} (最新: ${openclawLatest})`);
  }

  lines.push("");
  lines.push("渠道插件");
  if (!dingtalkInstalled) {
    lines.push("  钉钉: 未安装");
  } else if (!dingtalkLatest) {
    lines.push(`  钉钉: v${dingtalkInstalled}`);
  } else if (dingtalkInstalled === dingtalkLatest) {
    lines.push(`  钉钉: v${dingtalkInstalled} (最新)`);
  } else {
    lines.push(`  钉钉: v${dingtalkInstalled} (最新: ${dingtalkLatest})`);
  }

  lines.push("");
  lines.push("服务状态");
  lines.push(`  Gateway: ${gatewayRunning ? "运行中" : "未运行"}`);

  lines.push("");
  lines.push("配置文件");
  lines.push(cfg ? `  配置文件: ${CONFIG_FILE}` : "  配置文件: 未配置");

  note(lines.join("\n"), "状态详情");
  outro("完成");
  return 0;
}
