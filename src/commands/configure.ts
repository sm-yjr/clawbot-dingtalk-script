import {
  cancel,
  confirm,
  intro,
  isCancel,
  note,
  outro,
  password,
  select,
  spinner,
  text,
} from "@clack/prompts";
import type { CommandContext } from "../lib/context.js";
import { isPromptable } from "../lib/platform.js";
import {
  backupConfig,
  configExists,
  getByDotPath,
  migrateBrowserControlUrl,
  readAvailableModels,
  readConfig,
  setByDotPath,
  showCurrentConfig,
  writeConfig,
} from "../lib/config.js";
import { generateGatewayToken } from "../lib/tokens.js";
import { getServerIp } from "../lib/net.js";
import { resolveOpenclawBin } from "../lib/openclaw.js";
import { run } from "../lib/exec.js";
import { npmInstallGlobal } from "../lib/npm.js";

const CODING_PLAN_URL = "https://coding.dashscope.aliyuncs.com/v1";
const DEFAULT_BASE_URL = CODING_PLAN_URL;

const CODING_PLAN_MODELS = [
  { id: "dashscope/qwen3-max-2026-01-23", label: "Qwen3 Max Thinking（推荐）" },
  { id: "dashscope/qwen3-coder-plus", label: "Qwen3 Coder Plus" },
];

function pauseMessage(): string {
  return "按回车继续…";
}

async function pauseIfPromptable(promptable: boolean): Promise<void> {
  if (!promptable) return;
  const res = await text({
    message: pauseMessage(),
    defaultValue: "",
  });
  if (isCancel(res)) return;
}

function baseConfig(
  options: {
    baseUrl: string;
    apiKey: string;
    model: string;
    gatewayToken: string;
  },
  channels?: {
    dingtalk?: { clientId: string; clientSecret: string };
  },
) {
  const cfg: any = {
    gateway: {
      mode: "local",
      port: 18789,
      bind: "lan",
      auth: {
        mode: "token",
        token: options.gatewayToken,
      },
      http: {
        endpoints: {
          chatCompletions: { enabled: true },
        },
      },
    },
    agents: {
      defaults: {
        model: {
          primary: options.model,
        },
      },
    },
    models: {
      mode: "merge",
      providers: {
        dashscope: {
          baseUrl: options.baseUrl,
          apiKey: options.apiKey,
          api: "openai-completions",
          models: [
            {
              id: "qwen3-max-2026-01-23",
              name: "Qwen3 Max Thinking",
              contextWindow: 262144,
              maxTokens: 32768,
              reasoning: true,
              compat: {
                supportsDeveloperRole: false,
                supportsReasoningEffort: false,
              },
            },
            {
              id: "qwen3-coder-plus",
              name: "Qwen3 Coder Plus",
              contextWindow: 1000000,
              maxTokens: 65536,
            },
          ],
        },
      },
    },
    browser: {
      enabled: true,
      headless: true,
      noSandbox: true,
      defaultProfile: "clawd",
      profiles: {
        clawd: { cdpPort: 18800, color: "#FF4500" },
      },
    },
  };

  if (channels?.dingtalk) {
    cfg.channels = {
      "clawdbot-dingtalk": {
        enabled: true,
        clientId: channels.dingtalk.clientId,
        clientSecret: channels.dingtalk.clientSecret,
        replyMode: "markdown",
      },
    };
    cfg.plugins = {
      entries: {
        "clawdbot-dingtalk": { enabled: true },
      },
    };
  }

  return cfg;
}

async function installDingtalkPlugin(ctx: CommandContext): Promise<void> {
  const claw = await resolveOpenclawBin(ctx.env);
  const s = spinner();
  s.start("安装钉钉插件（clawdbot-dingtalk）...");

  if (claw) {
    const code = await run(claw, ["plugins", "install", "clawdbot-dingtalk"], {
      env: ctx.env,
      stdio: ctx.args.verbose ? "inherit" : "pipe",
    });
    if (code === 0) {
      s.stop("插件已安装");
      return;
    }
  }

  const res = await npmInstallGlobal("clawdbot-dingtalk@latest", {
    env: ctx.env,
    loglevel: ctx.args.npmLogLevel,
    verbose: ctx.args.verbose,
    legacyPeerDeps: ctx.args.npmLegacyPeerDeps,
  });
  if (res.ok) {
    s.stop("插件已安装");
  } else {
    s.stop("插件安装失败（已忽略）");
  }
}

async function showConfigStatus(): Promise<string> {
  const exists = await configExists();
  return exists ? "● 配置文件存在" : "○ 配置文件不存在";
}

async function updateModelConfig(ctx: CommandContext): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    note("配置文件不存在，请先运行「全新配置向导」。", "提示");
    return;
  }

  const currentBaseUrl = String(getByDotPath(cfg, "models.providers.dashscope.baseUrl") ?? "");
  const currentModel = String(getByDotPath(cfg, "agents.defaults.model.primary") ?? "");

  if (currentBaseUrl) note(`当前 Base URL: ${currentBaseUrl}`, "当前值");
  if (currentModel) note(`当前模型: ${currentModel}`, "当前值");

  const baseUrlInputRes = await text({
    message: "百炼 Base URL（回车保留当前）",
    defaultValue: currentBaseUrl || DEFAULT_BASE_URL,
  });
  if (isCancel(baseUrlInputRes)) return;
  const baseUrlInput = String(baseUrlInputRes);

  const apiKeyInputRes = await password({
    message: "百炼 API Key（回车保留当前）",
  });
  if (isCancel(apiKeyInputRes)) return;
  const apiKeyInput = String(apiKeyInputRes);

  const effectiveBaseUrl = baseUrlInput || currentBaseUrl || DEFAULT_BASE_URL;

  let newModel = "";
  if (effectiveBaseUrl === CODING_PLAN_URL) {
    const choiceRes = await select({
      message: "选择模型",
      options: [
        ...CODING_PLAN_MODELS.map((m) => ({ value: m.id, label: m.label })),
        { value: "__keep__", label: "保留当前模型" },
      ],
    });
    if (isCancel(choiceRes)) return;
    const choice = String(choiceRes);
    if (choice !== "__keep__") newModel = choice;
  } else {
    const models = await readAvailableModels();
    if (models.length === 0) {
      const manualRes = await text({
        message: "请输入模型（provider/model_id）",
        placeholder: "例如: dashscope/qwen3-max-2026-01-23",
      });
      if (isCancel(manualRes)) return;
      const manual = String(manualRes);
      if (manual) newModel = manual;
    } else {
      const choiceRes = await select({
        message: "选择模型",
        options: [
          ...models.map((m) => ({ value: m.id, label: `${m.id}  - ${m.name}` })),
          { value: "__keep__", label: "保留当前模型" },
        ],
      });
      if (isCancel(choiceRes)) return;
      const choice = String(choiceRes);
      if (choice !== "__keep__") newModel = choice;
    }
  }

  const hasChanges = Boolean(baseUrlInput || apiKeyInput || newModel);
  if (!hasChanges) {
    note("未做任何更改。", "提示");
    return;
  }

  await backupConfig();

  if (baseUrlInput) setByDotPath(cfg, "models.providers.dashscope.baseUrl", baseUrlInput);
  if (apiKeyInput) setByDotPath(cfg, "models.providers.dashscope.apiKey", apiKeyInput);
  if (newModel) setByDotPath(cfg, "agents.defaults.model.primary", newModel);

  await writeConfig(cfg, { backup: false });
  note("模型配置已更新。", "完成");
}

async function updateGatewayConfig(): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    note("配置文件不存在，请先运行「全新配置向导」。", "提示");
    return;
  }

  const currentPort = getByDotPath(cfg, "gateway.port");
  const currentBind = getByDotPath(cfg, "gateway.bind");

  const newPortRawRes = await text({
    message: "Gateway 端口（回车保留当前）",
    defaultValue: currentPort ? String(currentPort) : "18789",
  });
  if (isCancel(newPortRawRes)) return;
  const newPortRaw = String(newPortRawRes);

  const newBindRes = await text({
    message: "Gateway 绑定地址（127.0.0.1 或 0.0.0.0；回车保留当前）",
    defaultValue: currentBind ? String(currentBind) : "lan",
  });
  if (isCancel(newBindRes)) return;
  const newBind = String(newBindRes);

  let changed = false;
  await backupConfig();

  if (newPortRaw) {
    const n = Number(newPortRaw);
    if (!Number.isFinite(n) || n <= 0) {
      note("端口无效，已跳过更新。", "提示");
    } else {
      setByDotPath(cfg, "gateway.port", n);
      changed = true;
    }
  }

  if (newBind) {
    setByDotPath(cfg, "gateway.bind", newBind);
    changed = true;
  }

  if (changed) {
    await writeConfig(cfg, { backup: false });
    note("Gateway 配置已更新。", "完成");
  } else {
    note("未做任何更改。", "提示");
  }
}

async function regenerateToken(): Promise<void> {
  const cfg = await readConfig();
  if (!cfg) {
    note("配置文件不存在，请先运行「全新配置向导」。", "提示");
    return;
  }

  const token = generateGatewayToken();
  await backupConfig();
  setByDotPath(cfg, "gateway.auth.token", token);
  await writeConfig(cfg, { backup: false });
  note(token, "新的 Gateway Token（请妥善保存）");
}

async function runWizard(ctx: CommandContext): Promise<void> {
  const exists = await configExists();
  if (exists) {
    const ok = await confirm({
      message: "检测到已有配置文件，是否覆盖？",
      initialValue: false,
    });
    if (!ok) {
      note("已保留现有配置。", "提示");
      return;
    }
  }

  // Channel selection (only dingtalk or skip)
  const channelChoiceRes = await select({
    message: "选择要配置的渠道",
    options: [
      { value: "dingtalk", label: "钉钉 (DingTalk) - 需要 clientId + clientSecret" },
      { value: "skip", label: "跳过渠道配置" },
    ],
  });
  if (isCancel(channelChoiceRes)) return;
  const channelChoice = String(channelChoiceRes);

  let dingtalk: { clientId: string; clientSecret: string } | undefined;
  if (channelChoice === "dingtalk") {
    const clientIdRes = await text({ message: "钉钉 Client ID" });
    if (isCancel(clientIdRes)) return;
    const clientId = String(clientIdRes);
    if (!clientId) {
      note("Client ID 为空，跳过钉钉配置。", "提示");
    } else {
      const clientSecretRes = await password({ message: "钉钉 Client Secret" });
      if (isCancel(clientSecretRes)) return;
      const clientSecret = String(clientSecretRes);
      if (!clientSecret) {
        note("Client Secret 为空，跳过钉钉配置。", "提示");
      } else {
        dingtalk = { clientId, clientSecret };
      }
    }
  }

  note(
    [
      "提示：默认使用 Coding Plan Base URL",
      "普通百炼账号请输入 https://dashscope.aliyuncs.com/compatible-mode/v1",
    ].join("\n"),
    "AI 模型配置",
  );

  const baseUrlRes = await text({
    message: "百炼 Base URL",
    defaultValue: DEFAULT_BASE_URL,
  });
  if (isCancel(baseUrlRes)) return;
  const baseUrl = String(baseUrlRes);

  const apiKeyRes = await password({
    message: "百炼 API Key",
    validate(value) {
      if (!value) return "API Key 不能为空";
    },
  });
  if (isCancel(apiKeyRes)) return;
  const apiKey = String(apiKeyRes);

  let selectedModel = "";
  if ((baseUrl || DEFAULT_BASE_URL) === CODING_PLAN_URL) {
    const choiceRes = await select({
      message: "选择模型",
      options: CODING_PLAN_MODELS.map((m) => ({ value: m.id, label: m.label })),
    });
    if (isCancel(choiceRes)) return;
    selectedModel = String(choiceRes);
  } else {
    const models = await readAvailableModels();
    if (models.length === 0) {
      const modelRes = await text({
        message: "请输入模型（provider/model_id）",
        placeholder: "例如: dashscope/qwen3-max-2026-01-23",
      });
      if (isCancel(modelRes)) return;
      selectedModel = String(modelRes);
    } else {
      const choiceRes = await select({
        message: "选择模型",
        options: models.map((m) => ({ value: m.id, label: `${m.id}  - ${m.name}` })),
      });
      if (isCancel(choiceRes)) return;
      selectedModel = String(choiceRes);
    }
  }

  const token = generateGatewayToken();
  const cfg = baseConfig(
    { baseUrl: baseUrl || DEFAULT_BASE_URL, apiKey, model: selectedModel, gatewayToken: token },
    dingtalk ? { dingtalk } : undefined,
  );

  if (exists) await backupConfig();
  await writeConfig(cfg, { backup: false });

  if (dingtalk) {
        await installDingtalkPlugin(ctx);
  }

  const serverIp = await getServerIp();
  note(
    [
      `配置文件: ~/.openclaw/openclaw.json`,
      `当前模型: ${selectedModel}`,
      `已配置渠道: ${dingtalk ? "钉钉" : "无"}`,
    ].join("\n"),
    "配置完成",
  );

  note(
    [
      "请保存以下 Gateway Token：",
      token,
      "",
      `访问后台: http://127.0.0.1:18789/?token=${token}`,
      `远程服务器需先建立 SSH 隧道: ssh -L 18789:127.0.0.1:18789 $(whoami)@${serverIp}`,
    ].join("\n"),
    "重要信息",
  );

  if (dingtalk) {
    const claw = await resolveOpenclawBin(ctx.env);
    if (claw) {
      const s = spinner();
      s.start("安装并启动 Gateway 服务...");
      await run(claw, ["gateway", "install"], { env: ctx.env, stdio: ctx.args.verbose ? "inherit" : "pipe" });
      await run(claw, ["gateway", "start"], { env: ctx.env, stdio: ctx.args.verbose ? "inherit" : "pipe" });
      s.stop("Gateway 已尝试启动（如失败请手动运行）");
    }
  }
}

export async function runConfigure(ctx: CommandContext): Promise<number> {
  ctx.logger.info("=== Starting configure flow ===");
  if (!isPromptable(ctx.args.noPrompt)) {
    intro("🦀 Openclaw 配置");
    note("配置向导需要交互式终端（TTY）。", "错误");
    outro("请在交互式终端中运行");
    return 1;
  }

  await migrateBrowserControlUrl();

  while (true) {
    intro("🦀 Openclaw 配置");
    note(await showConfigStatus(), "配置状态");

    const choiceRes = await select({
      message: "选择操作",
      options: [
        { value: "view", label: "查看当前配置" },
        { value: "model", label: "修改 AI 模型配置" },
        { value: "gateway", label: "修改 Gateway 配置" },
        { value: "token", label: "重新生成 Token" },
        { value: "wizard", label: "全新配置向导（覆盖）" },
        { value: "exit", label: "返回主菜单" },
      ],
    });
    if (isCancel(choiceRes)) {
      cancel("已取消");
      return 0;
    }
    const choice = String(choiceRes);

    if (choice === "exit") {
      outro("返回主菜单");
      return 0;
    }

    switch (choice) {
      case "view": {
        const output = await showCurrentConfig();
        note(output, "openclaw.json");
        break;
      }
      case "model":
        await updateModelConfig(ctx);
        break;
      case "gateway":
        await updateGatewayConfig();
        break;
      case "token":
        await regenerateToken();
        break;
      case "wizard":
        await runWizard(ctx);
        break;
    }

    await pauseIfPromptable(true);
  }
}
