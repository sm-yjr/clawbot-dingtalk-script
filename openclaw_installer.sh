#!/usr/bin/env bash
set -euo pipefail

# Openclaw Bootstrap Installer (macOS + Linux)
# This file is intentionally kept small and stable.
#
# Responsibilities:
#   1) Detect OS + basic capabilities
#   2) Ensure Node.js (>=22) + npm exist
#   3) Run the real installer from npm (online update)
#
# Usage:
#   curl -fsSL https://<your-host>/openclaw_installer.sh | bash
#   ./openclaw_installer.sh --help
#
# Advanced:
#   ./openclaw_installer.sh --installer-version openclaw-installer@1.2.3
#   ./openclaw_installer.sh --no-self-update

INSTALLER_SPEC_DEFAULT="openclaw-installer@^1"
INSTALLER_SPEC="${OPENCLAW_INSTALLER_SPEC:-$INSTALLER_SPEC_DEFAULT}"
NO_SELF_UPDATE=0

COLOR_RESET="\033[0m"
COLOR_INFO="\033[38;2;255;138;91m"
COLOR_WARN="\033[38;2;255;176;32m"
COLOR_ERR="\033[38;2;226;61;45m"
COLOR_OK="\033[38;2;47;191;113m"

info() { printf "${COLOR_INFO}i${COLOR_RESET} %s\n" "$*"; }
warn() { printf "${COLOR_WARN}!${COLOR_RESET} %s\n" "$*"; }
ok()   { printf "${COLOR_OK}✓${COLOR_RESET} %s\n" "$*"; }
err()  { printf "${COLOR_ERR}✗${COLOR_RESET} %s\n" "$*" >&2; }
die()  { err "$*"; exit 1; }

command_exists() { command -v "$1" >/dev/null 2>&1; }

download() {
  local url="$1"
  if command_exists curl; then
    curl -fsSL --proto '=https' --tlsv1.2 "$url"
    return
  fi
  if command_exists wget; then
    wget -qO- "$url"
    return
  fi
  die "Missing downloader: need curl or wget."
}

maybe_sudo() {
  if [[ "${EUID:-$(id -u)}" -eq 0 ]]; then
    "$@"
    return
  fi
  if ! command_exists sudo; then
    die "This step requires root, but sudo is not available. Please run as root."
  fi
  sudo -E "$@"
}

detect_os() {
  local uname_s
  uname_s="$(uname -s 2>/dev/null || true)"
  case "$uname_s" in
    Darwin) echo "macos" ;;
    Linux)  echo "linux" ;;
    *)      echo "unknown" ;;
  esac
}

node_major() {
  if ! command_exists node; then
    echo "0"
    return
  fi
  local v
  v="$(node -v 2>/dev/null || true)"
  v="${v#v}"
  echo "${v%%.*}"
}

check_node_npm() {
  if ! command_exists node; then
    return 1
  fi
  if ! command_exists npm; then
    return 1
  fi
  local major
  major="$(node_major)"
  [[ "$major" -ge 22 ]]
}

detect_cn_mirrors() {
  # Explicit override
  case "${CLAWDBOT_USE_CN_MIRRORS:-}" in
    1) return 0 ;;
    0) return 1 ;;
  esac

  local is_china="false"

  # Method 1: TZ
  case "${TZ:-}" in
    Asia/Shanghai|Asia/Chongqing|Asia/Harbin|Asia/Urumqi|PRC) is_china="true" ;;
  esac

  # Method 2: /etc/timezone
  if [[ "$is_china" != "true" && -f /etc/timezone ]]; then
    if grep -qE "Asia/(Shanghai|Chongqing|Harbin)" /etc/timezone 2>/dev/null; then
      is_china="true"
    fi
  fi

  # Method 3: timedatectl
  if [[ "$is_china" != "true" ]] && command_exists timedatectl; then
    if timedatectl 2>/dev/null | grep -qE "Asia/(Shanghai|Chongqing)"; then
      is_china="true"
    fi
  fi

  # Method 4: locale
  local lang="${LANG:-}${LC_ALL:-}"
  if [[ "$is_china" != "true" && "$lang" == *"zh_CN"* ]]; then
    is_china="true"
  fi

  # Method 5: CST + zh (avoid US CST)
  if [[ "$is_china" != "true" ]]; then
    local tz=""
    tz="$(date +%Z 2>/dev/null || true)"
    if [[ "$tz" == "CST" && "$lang" == *"zh"* ]]; then
      is_china="true"
    fi
  fi

  [[ "$is_china" == "true" ]]
}

apply_cn_mirror_env() {
  export npm_config_registry="https://registry.npmmirror.com"
  export npm_config_prefer_offline="true"
  export npm_config_maxsockets="50"
  export npm_config_fetch_retries="5"
  export npm_config_fetch_retry_mintimeout="10000"
  export npm_config_fetch_retry_maxtimeout="60000"

  export SHARP_BINARY_HOST="https://npmmirror.com/mirrors/sharp"
  export SHARP_LIBVIPS_BINARY_HOST="https://npmmirror.com/mirrors/sharp-libvips"
  export npm_config_sharp_binary_host="https://npmmirror.com/mirrors/sharp"
  export npm_config_sharp_libvips_binary_host="https://npmmirror.com/mirrors/sharp-libvips"

  export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
  export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
  export NODEJS_ORG_MIRROR="https://npmmirror.com/mirrors/node/"
  export NVM_NODEJS_ORG_MIRROR="https://npmmirror.com/mirrors/node/"
  export N_NODE_MIRROR="https://npmmirror.com/mirrors/node/"
  export PUPPETEER_DOWNLOAD_BASE_URL="https://npmmirror.com/mirrors/chromium-browser-snapshots"
  export PLAYWRIGHT_DOWNLOAD_HOST="https://npmmirror.com/mirrors/playwright/"
  export SASS_BINARY_SITE="https://npmmirror.com/mirrors/node-sass/"
  export SQLITE3_BINARY_SITE="https://npmmirror.com/mirrors/sqlite3/"
  export SENTRYCLI_CDNURL="https://npmmirror.com/mirrors/sentry-cli/"
  export SWC_BINARY_SITE="https://npmmirror.com/mirrors/swc/"
  export CANVAS_BINARY_HOST="https://npmmirror.com/mirrors/canvas/"

  ok "CN mirrors enabled for this run (npm_config_registry=$npm_config_registry)"
}

install_homebrew_if_needed() {
  if command_exists brew; then
    return 0
  fi
  warn "Homebrew not found; installing..."

  local url="https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh"
  if [[ "${CLAWDBOT_USE_CN_MIRRORS:-0}" == "1" ]]; then
    url="https://mirrors.tuna.tsinghua.edu.cn/git/homebrew/install/raw/HEAD/install.sh"
    info "Using TUNA mirror for Homebrew installer"
  fi

  # shellcheck disable=SC2016
  /bin/bash -c "$(download "$url")"

  # Add brew to PATH for this process
  if [[ -x "/opt/homebrew/bin/brew" ]]; then
    eval "$(/opt/homebrew/bin/brew shellenv)"
  elif [[ -x "/usr/local/bin/brew" ]]; then
    eval "$(/usr/local/bin/brew shellenv)"
  fi

  command_exists brew || die "Homebrew install finished, but 'brew' is still not available."
  ok "Homebrew installed"
}

install_node_macos() {
  install_homebrew_if_needed
  warn "Installing Node.js 22 via Homebrew..."
  brew install node@22 >/dev/null 2>&1 || brew install node@22
  brew link node@22 --overwrite --force >/dev/null 2>&1 || true
}

install_node_linux() {
  if command_exists apt-get; then
    warn "Installing Node.js 22 via NodeSource (apt-get)..."
    download "https://deb.nodesource.com/setup_22.x" | maybe_sudo bash -
    maybe_sudo apt-get install -y nodejs
    return 0
  fi
  if command_exists dnf; then
    warn "Installing Node.js 22 via NodeSource (dnf)..."
    download "https://rpm.nodesource.com/setup_22.x" | maybe_sudo bash -
    maybe_sudo dnf install -y nodejs
    return 0
  fi
  if command_exists yum; then
    warn "Installing Node.js 22 via NodeSource (yum)..."
    download "https://rpm.nodesource.com/setup_22.x" | maybe_sudo bash -
    maybe_sudo yum install -y nodejs
    return 0
  fi
  if command_exists apk; then
    warn "Installing Node.js via apk..."
    maybe_sudo apk add --no-cache nodejs npm
    return 0
  fi

  die "Unsupported Linux distro (no apt-get/dnf/yum/apk found). Please install Node.js 22+ manually."
}

ensure_node_npm() {
  if check_node_npm; then
    ok "Node.js $(node -v) detected"
    ok "npm $(npm -v) detected"
    return 0
  fi

  local os
  os="$(detect_os)"
  case "$os" in
    macos) install_node_macos ;;
    linux) install_node_linux ;;
    *) die "Unsupported OS: $os (only macOS + Linux are supported)" ;;
  esac

  if ! check_node_npm; then
    die "Failed to install Node.js 22+ and npm. Please install manually, then re-run."
  fi
  ok "Node.js $(node -v) installed"
  ok "npm $(npm -v) installed"
}

has_action_arg() {
  local a
  for a in "$@"; do
    case "$a" in
      install|upgrade|configure|status|repair|uninstall|menu|channel) return 0 ;;
      --install|--upgrade|--upgrade-all|--upgrade-core|--upgrade-plugins|--configure|--status|--repair|--uninstall|--menu) return 0 ;;
      --channel-add|--channel-remove|--channel-configure|--channel-list|--channel-upgrade) return 0 ;;
    esac
  done
  return 1
}

run_npm_exec() {
  local prefer_offline="${1:-0}"
  shift || true

  local npm_args=(
    exec
    --yes
  )

  if [[ "$prefer_offline" == "1" ]]; then
    npm_args+=(--prefer-offline)
  fi

  npm_args+=(--package "$INSTALLER_SPEC" -- openclaw-installer "$@")

  # Run from a temp dir to avoid local project/package.json affecting `npm exec`
  # (e.g. when running this bootstrap inside a Node repo).
  local tmp_dir=""
  tmp_dir="$(mktemp -d 2>/dev/null || true)"
  if [[ -z "$tmp_dir" || ! -d "$tmp_dir" ]]; then
    tmp_dir="$(mktemp -d -t openclaw-installer 2>/dev/null || true)"
  fi
  if [[ -z "$tmp_dir" || ! -d "$tmp_dir" ]]; then
    die "Failed to create temp directory for npm exec."
  fi

  set +e
  local code=0
  if [[ "${CLAWDBOT_NO_PROMPT:-0}" != "1" && -t 1 && -r /dev/tty ]]; then
    (cd "$tmp_dir" && npm "${npm_args[@]}" < /dev/tty)
    code=$?
  else
    (cd "$tmp_dir" && npm "${npm_args[@]}")
    code=$?
  fi
  set -e

  rm -rf "$tmp_dir" 2>/dev/null || true
  return "$code"
}

main() {
  local forward_args=()

  # Parse bootstrap-only flags; everything else is forwarded to the npm CLI.
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --installer-version)
        INSTALLER_SPEC="${2:-}"
        [[ -n "$INSTALLER_SPEC" ]] || die "--installer-version requires a value"
        shift 2
        ;;
      --installer-version=*)
        INSTALLER_SPEC="${1#*=}"
        [[ -n "$INSTALLER_SPEC" ]] || die "--installer-version requires a value"
        shift
        ;;
      --no-self-update)
        NO_SELF_UPDATE=1
        shift
        ;;
      *)
        forward_args+=("$1")
        shift
        ;;
    esac
  done

  # Respect --no-prompt if provided.
  local a
  if ((${#forward_args[@]})); then
    for a in "${forward_args[@]}"; do
      if [[ "$a" == "--no-prompt" ]]; then
        export CLAWDBOT_NO_PROMPT=1
        break
      fi
    done
  fi

  # Detect + export CN mirrors mode (per-process only; do not persist npm config).
  local use_cn="${CLAWDBOT_USE_CN_MIRRORS:-}"
  if ((${#forward_args[@]})); then
    for a in "${forward_args[@]}"; do
      case "$a" in
        --cn-mirrors|--china) use_cn="1" ;;
        --no-cn-mirrors) use_cn="0" ;;
      esac
    done
  fi
  if [[ -z "$use_cn" ]]; then
    if detect_cn_mirrors; then
      use_cn="1"
      info "检测到中国大陆，自动启用国内镜像加速"
    else
      use_cn="0"
    fi
  fi
  export CLAWDBOT_USE_CN_MIRRORS="$use_cn"
  if [[ "$use_cn" == "1" ]]; then
    apply_cn_mirror_env
  fi

  ensure_node_npm

  # Pipe mode default: install (unless user explicitly chose an action)
  if [[ ! -t 0 ]]; then
    if ((${#forward_args[@]})); then
      if ! has_action_arg "${forward_args[@]}"; then
        forward_args+=(--install)
      fi
    else
      forward_args+=(--install)
    fi
  fi

  info "Running installer: ${INSTALLER_SPEC}"

  set +e
  local exit_code=0
  if [[ "$NO_SELF_UPDATE" == "1" ]]; then
    if ((${#forward_args[@]})); then
      run_npm_exec 1 "${forward_args[@]}"
    else
      run_npm_exec 1
    fi
    exit_code=$?
  else
    if ((${#forward_args[@]})); then
      run_npm_exec 0 "${forward_args[@]}"
    else
      run_npm_exec 0
    fi
    exit_code=$?
    if [[ "$exit_code" -ne 0 ]]; then
      warn "Installer failed; retrying with --prefer-offline..."
      if ((${#forward_args[@]})); then
        run_npm_exec 1 "${forward_args[@]}"
      else
        run_npm_exec 1
      fi
      exit_code=$?
    fi
  fi
  set -e

  if [[ "$exit_code" -ne 0 ]]; then
    err "Installer failed (exit code: $exit_code)"
    echo ""
    echo "Troubleshooting:"
    echo "  - Check network / registry access"
    echo "  - Try CN mirrors: CLAWDBOT_USE_CN_MIRRORS=1"
    echo "  - Pin installer version: --installer-version openclaw-installer@1.2.3"
  fi

  exit "$exit_code"
}

main "$@"
