import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import type { MirrorMode } from "./args.js";

export const CN_NPM_REGISTRY = "https://registry.npmmirror.com";
export const CN_GITHUB_MIRROR = "https://mirror.ghproxy.com/";
export const CN_HOMEBREW_API_DOMAIN = "https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles/api";
export const CN_HOMEBREW_BOTTLE_DOMAIN = "https://mirrors.tuna.tsinghua.edu.cn/homebrew-bottles";
export const CN_HOMEBREW_BREW_GIT_REMOTE = "https://mirrors.tuna.tsinghua.edu.cn/git/homebrew/brew.git";
export const CN_HOMEBREW_CORE_GIT_REMOTE = "https://mirrors.tuna.tsinghua.edu.cn/git/homebrew/homebrew-core.git";

export interface MirrorResolution {
  enabled: boolean;
  reason: string;
  env: NodeJS.ProcessEnv;
}

function hasZhCnLocale(env: NodeJS.ProcessEnv): boolean {
  const lang = `${env.LANG ?? ""}${env.LC_ALL ?? ""}`;
  return lang.includes("zh_CN");
}

function tzSuggestsChina(env: NodeJS.ProcessEnv): boolean {
  const tz = env.TZ ?? "";
  return (
    tz === "Asia/Shanghai" ||
    tz === "Asia/Chongqing" ||
    tz === "Asia/Harbin" ||
    tz === "Asia/Urumqi" ||
    tz === "PRC"
  );
}

function etcTimezoneSuggestsChina(): boolean {
  try {
    if (!existsSync("/etc/timezone")) return false;
    const data = readFileSync("/etc/timezone", "utf8");
    return /Asia\/(Shanghai|Chongqing|Harbin)/.test(data);
  } catch {
    return false;
  }
}

function timedatectlSuggestsChina(): boolean {
  try {
    const r = spawnSync("timedatectl", [], { encoding: "utf8" });
    if (r.error) return false;
    return /Asia\/(Shanghai|Chongqing)/.test(`${r.stdout ?? ""}${r.stderr ?? ""}`);
  } catch {
    return false;
  }
}

function dateCstAndZh(env: NodeJS.ProcessEnv): boolean {
  try {
    const r = spawnSync("date", ["+%Z"], { encoding: "utf8" });
    if (r.error) return false;
    const tz = (r.stdout ?? "").trim();
    if (tz !== "CST") return false;
    const lang = `${env.LANG ?? ""}${env.LC_ALL ?? ""}`;
    return lang.includes("zh");
  } catch {
    return false;
  }
}

export function getCnMirrorEnv(): NodeJS.ProcessEnv {
  return {
    npm_config_registry: CN_NPM_REGISTRY,
    npm_config_prefer_offline: "true",
    npm_config_maxsockets: "50",
    npm_config_fetch_retries: "5",
    npm_config_fetch_retry_mintimeout: "10000",
    npm_config_fetch_retry_maxtimeout: "60000",

    SHARP_BINARY_HOST: "https://npmmirror.com/mirrors/sharp",
    SHARP_LIBVIPS_BINARY_HOST: "https://npmmirror.com/mirrors/sharp-libvips",
    npm_config_sharp_binary_host: "https://npmmirror.com/mirrors/sharp",
    npm_config_sharp_libvips_binary_host: "https://npmmirror.com/mirrors/sharp-libvips",

    ELECTRON_MIRROR: "https://npmmirror.com/mirrors/electron/",
    ELECTRON_BUILDER_BINARIES_MIRROR: "https://npmmirror.com/mirrors/electron-builder-binaries/",

    NODEJS_ORG_MIRROR: "https://npmmirror.com/mirrors/node/",
    NVM_NODEJS_ORG_MIRROR: "https://npmmirror.com/mirrors/node/",
    N_NODE_MIRROR: "https://npmmirror.com/mirrors/node/",

    PUPPETEER_DOWNLOAD_BASE_URL: "https://npmmirror.com/mirrors/chromium-browser-snapshots",
    PLAYWRIGHT_DOWNLOAD_HOST: "https://npmmirror.com/mirrors/playwright/",

    SASS_BINARY_SITE: "https://npmmirror.com/mirrors/node-sass/",
    SQLITE3_BINARY_SITE: "https://npmmirror.com/mirrors/sqlite3/",
    SENTRYCLI_CDNURL: "https://npmmirror.com/mirrors/sentry-cli/",
    SWC_BINARY_SITE: "https://npmmirror.com/mirrors/swc/",
    CANVAS_BINARY_HOST: "https://npmmirror.com/mirrors/canvas/",

    HOMEBREW_API_DOMAIN: CN_HOMEBREW_API_DOMAIN,
    HOMEBREW_BOTTLE_DOMAIN: CN_HOMEBREW_BOTTLE_DOMAIN,
    HOMEBREW_BREW_GIT_REMOTE: CN_HOMEBREW_BREW_GIT_REMOTE,
    HOMEBREW_CORE_GIT_REMOTE: CN_HOMEBREW_CORE_GIT_REMOTE,
  };
}

export function githubUrl(original: string, useCnMirror: boolean): string {
  if (!useCnMirror) return original;
  return `${CN_GITHUB_MIRROR}${original}`;
}

export function resolveMirrors(mode: MirrorMode, env: NodeJS.ProcessEnv = process.env): MirrorResolution {
  if (mode === "on") {
    return { enabled: true, reason: "CLI/env forced on", env: getCnMirrorEnv() };
  }
  if (mode === "off") {
    return { enabled: false, reason: "CLI/env forced off", env: {} };
  }

  // auto
  if (tzSuggestsChina(env)) {
    return { enabled: true, reason: "TZ indicates China", env: getCnMirrorEnv() };
  }
  if (etcTimezoneSuggestsChina()) {
    return { enabled: true, reason: "/etc/timezone indicates China", env: getCnMirrorEnv() };
  }
  if (timedatectlSuggestsChina()) {
    return { enabled: true, reason: "timedatectl indicates China", env: getCnMirrorEnv() };
  }
  if (hasZhCnLocale(env)) {
    return { enabled: true, reason: "zh_CN locale indicates China", env: getCnMirrorEnv() };
  }
  if (dateCstAndZh(env)) {
    return { enabled: true, reason: "CST+zh indicates China", env: getCnMirrorEnv() };
  }
  return { enabled: false, reason: "auto-detect off", env: {} };
}
