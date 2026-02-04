import { cancel, intro, isCancel, outro, select } from "@clack/prompts";
import type { ParsedArgs } from "../lib/args.js";
import type { CommandContext } from "../lib/context.js";
import { resolveOpenclawVersion } from "../lib/openclaw.js";
import { runChannel } from "./channel.js";
import { runConfigure } from "./configure.js";
import { runInstall } from "./install.js";
import { runRepair } from "./repair.js";
import { runStatus } from "./status.js";
import { runUninstall } from "./uninstall.js";
import { runUpgrade } from "./upgrade.js";

export async function runMenu(ctx: CommandContext): Promise<number> {
  intro("🦀 Openclaw Manager");

  const installed = await resolveOpenclawVersion(ctx.env);
  if (installed) {
    // eslint-disable-next-line no-console
    console.log(`\n  当前版本: ${installed}`);
  } else {
    // eslint-disable-next-line no-console
    console.log("\n  状态: 未安装");
  }

  while (true) {
    const choice = await select({
      message: "选择操作",
      options: [
        { value: "install", label: "安装 Openclaw (Install)" },
        { value: "upgrade", label: "升级 Openclaw (Upgrade)" },
        { value: "configure", label: "更新配置 (Configure)" },
        { value: "channel", label: "渠道插件 (Channels)" },
        { value: "status", label: "查看状态 (Status)" },
        { value: "repair", label: "修复问题 (Repair)" },
        { value: "uninstall", label: "完全卸载 (Uninstall)" },
        { value: "exit", label: "退出" },
      ],
    });

    if (isCancel(choice)) {
      cancel("已取消");
      outro("退出");
      return 0;
    }

    const a = String(choice);
    if (a === "exit") {
      outro("退出");
      return 0;
    }

    const next: ParsedArgs = { ...ctx.args };
    next.action = a as any;
    if (a === "install") await runInstall({ ...ctx, args: next });
    else if (a === "upgrade") await runUpgrade({ ...ctx, args: next });
    else if (a === "status") await runStatus({ ...ctx, args: next });
    else if (a === "channel") {
      next.action = "channel";
      next.channelAction = undefined;
      next.channelTarget = undefined;
      await runChannel({ ...ctx, args: next });
    } else if (a === "configure") await runConfigure({ ...ctx, args: next });
    else if (a === "repair") await runRepair({ ...ctx, args: next });
    else if (a === "uninstall") await runUninstall({ ...ctx, args: next });
  }
}
