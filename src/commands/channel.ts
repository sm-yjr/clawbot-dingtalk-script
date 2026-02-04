import { confirm, intro, note, outro, password, select, spinner, text } from "@clack/prompts";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ChannelAction } from "../lib/args.js";
import type { CommandContext } from "../lib/context.js";
import { migrateBrowserControlUrl, readConfig, writeConfig } from "../lib/config.js";
import { run } from "../lib/exec.js";
import { getInstalledPluginVersion, resolveOpenclawBin } from "../lib/openclaw.js";
import { getLatestVersion, npmInstallGlobal } from "../lib/npm.js";
import { isPromptable } from "../lib/platform.js";

type SupportedChannel = "dingtalk";

function normalizeChannel(input: string | undefined): SupportedChannel | null {
  if (!input) return null;
  if (input === "dingtalk") return "dingtalk";
  return null;
}

function ensureObject(v: unknown): Record<string, unknown> {
  if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  return {};
}

async function installChannelPlugin(ctx: CommandContext, pkg: string, displayName: string): Promise<boolean> {
  const { env, args } = ctx;
  const claw = await resolveOpenclawBin(env);

  if (claw) {
    if ((await run(claw, ["plugins", "install", pkg], { env, stdio: args.verbose ? "inherit" : "pipe" })) === 0) return true;
    if ((await run(claw, ["plugins", "update", pkg], { env, stdio: args.verbose ? "inherit" : "pipe" })) === 0) return true;
  }

  const s = spinner();
  s.start(`下载 ${displayName} 插件...`);
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "openclaw-plugin-"));
  const packCode = await run("npm", ["pack", pkg, "--pack-destination", tmp, "--loglevel", args.npmLogLevel], {
    env,
    stdio: args.verbose ? "inherit" : "pipe",
  });
  if (packCode !== 0) {
    s.stop("下载失败");
    await fs.rm(tmp, { recursive: true, force: true });
    return false;
  }
  const files = await fs.readdir(tmp);
  const tarball = files.find((f) => f.endsWith(".tgz"));
  if (!tarball) {
    s.stop("下载失败");
    await fs.rm(tmp, { recursive: true, force: true });
    return false;
  }
  const extensionsDir = path.join(os.homedir(), ".openclaw", "extensions");
  const pluginDir = path.join(extensionsDir, pkg);
  await fs.mkdir(extensionsDir, { recursive: true });
  await fs.rm(pluginDir, { recursive: true, force: true });
  await fs.mkdir(pluginDir, { recursive: true });
  const tarCode = await run("tar", ["-xzf", path.join(tmp, tarball), "-C", pluginDir, "--strip-components=1"], {
    env,
    stdio: args.verbose ? "inherit" : "pipe",
  });
  if (tarCode !== 0) {
    s.stop("解压失败");
    await fs.rm(tmp, { recursive: true, force: true });
    return false;
  }
  s.stop("安装依赖...");
  const installArgs = ["install", "--omit=dev", "--no-fund", "--no-audit"];
  if (args.npmLegacyPeerDeps) installArgs.push("--legacy-peer-deps");
  const depCode = await run("npm", installArgs, { env, cwd: pluginDir, stdio: args.verbose ? "inherit" : "pipe" });
  await fs.rm(tmp, { recursive: true, force: true });
  if (depCode !== 0) return false;
  return true;
}

async function removeChannelPlugin(ctx: CommandContext, pkg: string, displayName: string): Promise<boolean> {
  const { env, args } = ctx;
  const claw = await resolveOpenclawBin(env);
  if (claw) {
    if ((await run(claw, ["plugins", "uninstall", pkg], { env, stdio: args.verbose ? "inherit" : "pipe" })) === 0) return true;
  }
  // Fallback: remove extension dir and npm global
  await fs.rm(path.join(os.homedir(), ".openclaw", "extensions", pkg), { recursive: true, force: true });
  await run("npm", ["uninstall", "-g", pkg, "--no-fund", "--no-audit"], { env, stdio: args.verbose ? "inherit" : "pipe" });
  return true;
}

async function upgradeChannelPlugin(ctx: CommandContext, pkg: string, displayName: string): Promise<boolean> {
  const { env, args } = ctx;
  const claw = await resolveOpenclawBin(env);
  if (claw) {
    if ((await run(claw, ["plugins", "update", pkg], { env, stdio: args.verbose ? "inherit" : "pipe" })) === 0) return true;
  }
  const res = await npmInstallGlobal(`${pkg}@latest`, {
    env,
    loglevel: args.npmLogLevel,
    verbose: args.verbose,
    legacyPeerDeps: args.npmLegacyPeerDeps,
  });
  if (res.ok) return true;
  return installChannelPlugin(ctx, pkg, displayName);
}

async function listChannels(ctx: CommandContext): Promise<void> {
  const dingtalkInstalled = await getInstalledPluginVersion("clawdbot-dingtalk", ctx.env);
  const dingtalkLatest = await getLatestVersion("clawdbot-dingtalk", "latest", ctx.env);

  note(
    [
      dingtalkInstalled
        ? `钉钉插件: v${dingtalkInstalled}${dingtalkLatest && dingtalkInstalled !== dingtalkLatest ? ` (最新: ${dingtalkLatest})` : " (最新)"}`
        : "钉钉插件: 未安装",
    ].join("\n"),
    "渠道状态",
  );
}

async function runChannelsMenu(ctx: CommandContext): Promise<number> {
  while (true) {
    const choice = await select({
      message: "选择操作",
      options: [
        { value: "list", label: "查看状态 (List)" },
        { value: "add", label: "添加渠道 (Add)" },
        { value: "upgrade", label: "升级插件 (Upgrade)" },
        { value: "remove", label: "移除渠道 (Remove)" },
        { value: "exit", label: "返回主菜单" },
      ],
    });
    if (choice === "exit") return 0;
    if (choice === "list") {
      await listChannels(ctx);
    } else if (choice === "add") {
      const pick = await select({
        message: "选择要添加的渠道",
        options: [
          { value: "dingtalk", label: "钉钉 (DingTalk)" },
          { value: "back", label: "返回" },
        ],
      });
      if (pick === "dingtalk") {
        await runChannel({ ...ctx, args: { ...ctx.args, channelAction: "add", channelTarget: "dingtalk" } });
      }
    } else if (choice === "upgrade") {
      await upgradeChannelPlugin(ctx, "clawdbot-dingtalk", "钉钉");
      outro("✅ 插件升级完成");
    } else if (choice === "remove") {
      const pick = await select({
        message: "选择要移除的渠道",
        options: [
          { value: "dingtalk", label: "钉钉 (DingTalk)" },
          { value: "back", label: "返回" },
        ],
      });
      if (pick === "dingtalk") {
        await runChannel({ ...ctx, args: { ...ctx.args, channelAction: "remove", channelTarget: "dingtalk" } });
      }
    }
  }
}

export async function runChannel(ctx: CommandContext): Promise<number> {
  const { args, env } = ctx;

  await migrateBrowserControlUrl();

  const action: ChannelAction | undefined = args.channelAction;
  const target = normalizeChannel(args.channelTarget);

  intro("📡 渠道插件");
  ctx.logger.info(`=== Channel flow (${action ?? "menu"}) ===`);

  if (!action) {
    if (!isPromptable(args.noPrompt)) {
      note("缺少渠道操作参数（--channel-add/remove/configure/list）。", "用法");
      outro("❌ 参数错误");
      return 2;
    }
    return runChannelsMenu(ctx);
  }

  if (action !== "list" && !target) {
    note("当前仅支持: dingtalk", "支持的渠道");
    outro("❌ 参数错误");
    return 2;
  }

  if (action === "list") {
    await listChannels(ctx);
    outro("完成");
    return 0;
  }

  if (!isPromptable(args.noPrompt) && (action === "add" || action === "configure")) {
    note("非交互模式下需要手动写入配置文件或提供环境变量。", "提示");
    outro("❌ 参数错误");
    return 2;
  }

  const cfg = (await readConfig()) ?? {};
  cfg.channels = ensureObject((cfg as any).channels);
  cfg.plugins = ensureObject((cfg as any).plugins);
  (cfg.plugins as any).entries = ensureObject((cfg.plugins as any).entries);

  if (action === "remove") {
    if (
      !(await confirm({
        message: "确定要移除钉钉渠道配置吗？",
        initialValue: false,
      }))
    ) {
      outro("已取消");
      return 0;
    }
    delete (cfg.channels as any)["clawdbot-dingtalk"];
    delete (cfg.plugins as any).entries["clawdbot-dingtalk"];
    await writeConfig(cfg, { backup: true });
    await removeChannelPlugin(ctx, "clawdbot-dingtalk", "钉钉");
    outro("✅ 已移除钉钉渠道配置");
    return 0;
  }

  if (action === "upgrade") {
    await upgradeChannelPlugin(ctx, "clawdbot-dingtalk", "钉钉");
    outro("✅ 钉钉插件已升级");
    return 0;
  }

  // add/configure
  const mode = await select({
    message: "回复模式",
    options: [
      { value: "markdown", label: "markdown（推荐）" },
      { value: "text", label: "text" },
    ],
    initialValue: "markdown",
  });

  const clientId = await text({
    message: "钉钉 Client ID",
    placeholder: "从 钉钉开放平台 > 应用开发 > 凭证与基础信息 获取",
    validate(value) {
      if (!value) return "Client ID 不能为空";
    },
  });

  const clientSecret = await password({
    message: "钉钉 Client Secret",
    validate(value) {
      if (!value) return "Client Secret 不能为空";
    },
  });

  (cfg.channels as any)["clawdbot-dingtalk"] = {
    enabled: true,
    clientId,
    clientSecret,
    replyMode: mode,
  };

  (cfg.plugins as any).entries["clawdbot-dingtalk"] = { enabled: true };

  await writeConfig(cfg, { backup: true });

  const s = spinner();
  s.start("安装/升级钉钉插件（clawdbot-dingtalk）...");
  const ok = await installChannelPlugin(ctx, "clawdbot-dingtalk", "钉钉");
  s.stop(ok ? "插件已安装" : "插件安装失败（已写入配置）");

  outro(action === "add" ? "✅ 已添加钉钉渠道" : "✅ 已更新钉钉渠道");
  return 0;
}
