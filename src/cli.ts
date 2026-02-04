import { intro, note, outro } from "@clack/prompts";
import { parseArgs } from "./lib/args.js";
import { detectOS, isPromptable } from "./lib/platform.js";
import { resolveMirrors } from "./lib/mirrors.js";
import { initLogger } from "./lib/logging.js";
import type { CommandContext } from "./lib/context.js";
import { runInstall } from "./commands/install.js";
import { runUpgrade } from "./commands/upgrade.js";
import { runStatus } from "./commands/status.js";
import { runMenu } from "./commands/menu.js";
import { runChannel } from "./commands/channel.js";
import { runConfigure } from "./commands/configure.js";
import { runRepair } from "./commands/repair.js";
import { runUninstall } from "./commands/uninstall.js";

function printHelp() {
  // Keep this concise; the bootstrap script should be the main entry for end users.
  // This CLI still supports direct execution (npm exec / global install / local dev).
  // eslint-disable-next-line no-console
  console.log(`
openclaw-installer (macOS + Linux)

Usage:
  openclaw-installer [action] [options]
  openclaw-installer --install|--upgrade|--status|...

Actions:
  install        Install Openclaw (default in pipe mode)
  upgrade        Upgrade Openclaw
  status         Show status
  menu           Interactive menu
  channel        Channel plugins (dingtalk)
  configure      Configure wizard (placeholder)
  repair         Diagnostics
  uninstall      Uninstall

Common options:
  --no-prompt              Disable prompts (CI)
  --no-onboard             Skip onboarding/config wizard
  --cn-mirrors|--china     Use China mirrors (auto-detected by default)
  --no-cn-mirrors          Disable China mirrors
  --dry-run                Print actions (no changes)
  --verbose                Show command output
  --log                    Enable installer logging
  --log-file <path>        Write logs to file
  --log-level <level>      debug|info|warn|error (default: info)
  --log-history <n>        Number of log files to keep

Install/upgrade:
  --version <version|tag>  Install Openclaw version (default: latest)
  --beta                   Use openclaw@beta
  --install-method npm|git Install via npm or git checkout
  --git-dir <path>         Git checkout directory (default: ~/openclaw)
  --no-git-update          Skip git pull when using git method
  --file-tools|--no-file-tools  Install file parsing tools (default: on)
  --python|--no-python          Install Python 3.12 (default: on)
  --legacy-peer-deps           Ignore peer dependency conflicts (default: on)
  --no-legacy-peer-deps        Disable legacy peer deps mode

Channel:
  --channel-add dingtalk
  --channel-remove dingtalk
  --channel-configure dingtalk
  --channel-list
  --channel-upgrade dingtalk
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return 0;
  }

  // Mirrors are applied per-process (no persistent npm config writes).
  const mirrors = resolveMirrors(args.mirrorMode);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...mirrors.env,
    CLAWDBOT_USE_CN_MIRRORS: mirrors.enabled ? "1" : "0",
    CLAWDBOT_NPM_LOGLEVEL: args.npmLogLevel,
    CLAWDBOT_NPM_LEGACY_PEER_DEPS: args.npmLegacyPeerDeps ? "1" : "0",
    CLAWDBOT_NO_PROMPT: args.noPrompt ? "1" : "0",
    CLAWDBOT_DRY_RUN: args.dryRun ? "1" : "0",
    CLAWDBOT_NO_ONBOARD: args.noOnboard ? "1" : "0",
  };
  const os = detectOS();
  const logger = await initLogger({
    enabled: args.logEnabled,
    level: args.logLevel,
    logFile: args.logFile || undefined,
    history: args.logHistory,
  });
  const originalPath = process.env.PATH ?? "";

  // Default action: menu if promptable, else install
  if (!args.action) {
    if (isPromptable(args.noPrompt)) args.action = "menu";
    else args.action = "install";
  }

  if (mirrors.enabled && args.verbose) {
    intro("镜像模式");
    note(`CN mirrors enabled (${mirrors.reason})\nregistry=${mirrors.env.npm_config_registry}`, "环境");
    outro("继续");
  }

  const ctx: CommandContext = { env, args, logger, os, mirrors, originalPath };

  switch (args.action) {
    case "install":
      return runInstall(ctx);
    case "upgrade":
      return runUpgrade(ctx);
    case "status":
      return runStatus(ctx);
    case "menu":
      if (!isPromptable(args.noPrompt)) {
        note("当前不可交互（stdin/stdout 非 TTY 或 --no-prompt），已改为执行安装流程。", "提示");
        return runInstall({ ...ctx, args: { ...args, action: "install" } });
      }
      return runMenu(ctx);
    case "channel":
      if (!isPromptable(args.noPrompt) && (args.channelAction === "add" || args.channelAction === "configure")) {
        note("非交互模式下需要通过环境变量/参数提供渠道信息（当前版本仅支持交互输入）。", "提示");
        return 2;
      }
      return runChannel(ctx);
    case "configure":
      return runConfigure(ctx);
    case "repair":
      return runRepair(ctx);
    case "uninstall":
      return runUninstall(ctx);
    default:
      note(`未知操作: ${String(args.action)}`, "错误");
      printHelp();
      return 2;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    // eslint-disable-next-line no-console
    console.error(e);
    process.exitCode = 1;
  });
