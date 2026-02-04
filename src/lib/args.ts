export type Action =
  | "install"
  | "upgrade"
  | "configure"
  | "status"
  | "repair"
  | "uninstall"
  | "menu"
  | "channel";

import os from "node:os";
import path from "node:path";

export type UpgradeTarget = "all" | "core" | "plugins";
export type InstallMethod = "npm" | "git";
export type MirrorMode = "auto" | "on" | "off";
export type ChannelAction = "add" | "remove" | "configure" | "list" | "upgrade";
export type LogLevel = "debug" | "info" | "warn" | "error";

export interface ParsedArgs {
  action?: Action;
  upgradeTarget: UpgradeTarget;
  installMethod: InstallMethod;
  installMethodExplicit: boolean;
  gitDir: string;
  gitUpdate: boolean;
  openclawVersion: string;
  beta: boolean;
  noPrompt: boolean;
  noOnboard: boolean;
  dryRun: boolean;
  verbose: boolean;
  mirrorMode: MirrorMode;
  installFileTools: boolean;
  installPython: boolean;
  logEnabled: boolean;
  logFile: string | null;
  logLevel: LogLevel;
  logHistory: number;
  npmLogLevel: string;
  npmLegacyPeerDeps: boolean;
  help: boolean;

  uninstallPurge: boolean;
  uninstallKeepConfig: boolean;

  channelAction?: ChannelAction;
  channelTarget?: string;

  unknown: string[];
}

function envBool(env: NodeJS.ProcessEnv, key: string, defaultValue = false): boolean {
  const v = env[key];
  if (v === undefined) return defaultValue;
  return v === "1" || v.toLowerCase() === "true";
}

function envStr(env: NodeJS.ProcessEnv, key: string, defaultValue: string): string {
  const v = env[key];
  return v === undefined || v === "" ? defaultValue : v;
}

function envInt(env: NodeJS.ProcessEnv, key: string, defaultValue: number): number {
  const v = env[key];
  if (!v) return defaultValue;
  const parsed = Number.parseInt(v, 10);
  return Number.isFinite(parsed) ? parsed : defaultValue;
}

function envLogLevel(env: NodeJS.ProcessEnv, key: string, defaultValue: LogLevel): LogLevel {
  const v = env[key]?.toLowerCase();
  if (v === "debug" || v === "info" || v === "warn" || v === "error") return v;
  return defaultValue;
}

function envMirrorMode(env: NodeJS.ProcessEnv): MirrorMode {
  const v = env["CLAWDBOT_USE_CN_MIRRORS"];
  if (v === "1" || v?.toLowerCase() === "true") return "on";
  if (v === "0" || v?.toLowerCase() === "false") return "off";
  return "auto";
}

export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): ParsedArgs {
  const args: ParsedArgs = {
    action: undefined,
    upgradeTarget: (env["CLAWDBOT_UPGRADE_TARGET"] as UpgradeTarget) ?? "all",
    installMethod: (env["CLAWDBOT_INSTALL_METHOD"] as InstallMethod) ?? "npm",
    installMethodExplicit: Boolean(env["CLAWDBOT_INSTALL_METHOD"]),
    gitDir: envStr(env, "CLAWDBOT_GIT_DIR", path.join(os.homedir(), "openclaw")),
    gitUpdate: envBool(env, "CLAWDBOT_GIT_UPDATE", true),
    openclawVersion: envStr(env, "CLAWDBOT_VERSION", "latest"),
    beta: envBool(env, "CLAWDBOT_BETA", false),
    noPrompt: envBool(env, "CLAWDBOT_NO_PROMPT", false),
    noOnboard: envBool(env, "CLAWDBOT_NO_ONBOARD", false),
    dryRun: envBool(env, "CLAWDBOT_DRY_RUN", false),
    verbose: envBool(env, "CLAWDBOT_VERBOSE", false),
    mirrorMode: envMirrorMode(env),
    installFileTools: envBool(env, "CLAWDBOT_FILE_TOOLS", true),
    installPython: envBool(env, "CLAWDBOT_PYTHON", true),
    logEnabled: envBool(env, "CLAWDBOT_LOG", false),
    logFile: envStr(env, "CLAWDBOT_LOG_FILE", ""),
    logLevel: envLogLevel(env, "CLAWDBOT_LOG_LEVEL", "info"),
    logHistory: envInt(env, "CLAWDBOT_LOG_HISTORY", 5),
    npmLogLevel: envStr(env, "CLAWDBOT_NPM_LOGLEVEL", "error"),
    // Default to legacy peer deps to reduce npm v7+ peer resolution failures (legacy script behavior goal).
    npmLegacyPeerDeps: envBool(env, "CLAWDBOT_NPM_LEGACY_PEER_DEPS", true),
    help: false,
    uninstallPurge: envBool(env, "CLAWDBOT_UNINSTALL_PURGE", false),
    uninstallKeepConfig: envBool(env, "CLAWDBOT_UNINSTALL_KEEP_CONFIG", false),
    unknown: [],
  };

  const envAction = env["CLAWDBOT_ACTION"] as Action | undefined;
  if (envAction) args.action = envAction;

  const rest = [...argv];

  // Subcommand mode: openclaw-installer <action> ...
  if (rest.length > 0 && !rest[0].startsWith("-")) {
    const maybeAction = rest[0];
    if (
      maybeAction === "install" ||
      maybeAction === "upgrade" ||
      maybeAction === "configure" ||
      maybeAction === "status" ||
      maybeAction === "repair" ||
      maybeAction === "uninstall" ||
      maybeAction === "menu" ||
      maybeAction === "channel"
    ) {
      args.action = maybeAction;
      rest.shift();
      if (maybeAction === "channel") {
        const sub = rest[0];
        if (
          sub &&
          (sub === "add" || sub === "remove" || sub === "configure" || sub === "list" || sub === "upgrade")
        ) {
          args.channelAction = sub;
          rest.shift();
          if (sub !== "list") {
            args.channelTarget = rest[0];
            if (args.channelTarget) rest.shift();
          }
        }
      }
    }
  }

  while (rest.length > 0) {
    const cur = rest.shift()!;
    switch (cur) {
      // Help
      case "--help":
      case "-h":
        args.help = true;
        break;

      // Actions (flag compatibility)
      case "--install":
        args.action = "install";
        break;
      case "--upgrade":
        args.action = "upgrade";
        break;
      case "--configure":
        args.action = "configure";
        break;
      case "--status":
        args.action = "status";
        break;
      case "--repair":
        args.action = "repair";
        break;
      case "--uninstall":
        args.action = "uninstall";
        break;
      case "--menu":
        args.action = "menu";
        break;

      // Upgrade targets
      case "--upgrade-all":
        args.action = "upgrade";
        args.upgradeTarget = "all";
        break;
      case "--upgrade-core":
        args.action = "upgrade";
        args.upgradeTarget = "core";
        break;
      case "--upgrade-plugins":
        args.action = "upgrade";
        args.upgradeTarget = "plugins";
        break;

      // Install method
      case "--install-method":
      case "--method": {
        const v = rest.shift();
        if (v === "npm" || v === "git") {
          args.installMethod = v;
          args.installMethodExplicit = true;
        }
        else args.unknown.push(cur, v ?? "");
        break;
      }
      case "--npm":
        args.installMethod = "npm";
        args.installMethodExplicit = true;
        break;
      case "--git":
      case "--github":
        args.installMethod = "git";
        args.installMethodExplicit = true;
        break;

      // Version
      case "--version": {
        const v = rest.shift();
        if (v) args.openclawVersion = v;
        else args.unknown.push(cur);
        break;
      }
      case "--beta":
        args.beta = true;
        break;

      // Prompting
      case "--no-prompt":
        args.noPrompt = true;
        break;
      case "--no-onboard":
        args.noOnboard = true;
        break;

      // Mirrors
      case "--cn-mirrors":
      case "--china":
        args.mirrorMode = "on";
        break;
      case "--no-cn-mirrors":
        args.mirrorMode = "off";
        break;

      // Dry-run / verbose
      case "--dry-run":
        args.dryRun = true;
        break;
      case "--verbose":
        args.verbose = true;
        break;

      // Git options
      case "--git-dir":
      case "--dir": {
        const v = rest.shift();
        if (v) args.gitDir = v;
        else args.unknown.push(cur);
        break;
      }
      case "--no-git-update":
        args.gitUpdate = false;
        break;

      // Logging
      case "--log":
        args.logEnabled = true;
        break;
      case "--log-file": {
        const v = rest.shift();
        if (v) {
          args.logEnabled = true;
          args.logFile = v;
        } else args.unknown.push(cur);
        break;
      }
      case "--log-level": {
        const v = rest.shift();
        if (v && (v === "debug" || v === "info" || v === "warn" || v === "error")) {
          args.logEnabled = true;
          args.logLevel = v;
        } else {
          args.unknown.push(cur, v ?? "");
        }
        break;
      }
      case "--log-history": {
        const v = rest.shift();
        if (!v) {
          args.unknown.push(cur);
          break;
        }
        const parsed = Number.parseInt(v, 10);
        if (Number.isFinite(parsed) && parsed > 0) {
          args.logEnabled = true;
          args.logHistory = parsed;
        } else {
          args.unknown.push(cur, v);
        }
        break;
      }

      // Optional deps
      case "--file-tools":
        args.installFileTools = true;
        break;
      case "--no-file-tools":
        args.installFileTools = false;
        break;
      case "--python":
        args.installPython = true;
        break;
      case "--no-python":
        args.installPython = false;
        break;

      // npm flags
      case "--legacy-peer-deps":
        args.npmLegacyPeerDeps = true;
        break;
      case "--no-legacy-peer-deps":
        args.npmLegacyPeerDeps = false;
        break;

      // Uninstall options
      case "--purge":
        args.uninstallPurge = true;
        break;
      case "--keep-config":
        args.uninstallKeepConfig = true;
        break;

      // Channel management (flag compatibility)
      case "--channel-add":
        args.action = "channel";
        args.channelAction = "add";
        args.channelTarget = rest.shift();
        break;
      case "--channel-remove":
        args.action = "channel";
        args.channelAction = "remove";
        args.channelTarget = rest.shift();
        break;
      case "--channel-configure":
        args.action = "channel";
        args.channelAction = "configure";
        args.channelTarget = rest.shift();
        break;
      case "--channel-list":
        args.action = "channel";
        args.channelAction = "list";
        break;
      case "--channel-upgrade":
        args.action = "channel";
        args.channelAction = "upgrade";
        args.channelTarget = rest.shift();
        break;

      default:
        args.unknown.push(cur);
        break;
    }
  }

  if (args.upgradeTarget !== "all" && args.upgradeTarget !== "core" && args.upgradeTarget !== "plugins") {
    args.upgradeTarget = "all";
  }
  if (args.installMethod !== "npm" && args.installMethod !== "git") {
    args.installMethod = "npm";
  }
  if (args.verbose && args.npmLogLevel === "error") {
    args.npmLogLevel = "notice";
  }
  if (!args.logEnabled && args.logFile) {
    args.logEnabled = true;
  }

  return args;
}
