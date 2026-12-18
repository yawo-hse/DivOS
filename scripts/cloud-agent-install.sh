#!/usr/bin/env bash
# Снимок Cloud Agent (environment build): Node + .NET 10 по global.json, restore/build C#.
# Не гоняем полный test/run-all.mjs здесь — это делает агент/CI (install должен быть быстрым).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DOTNET_ROOT="${DOTNET_ROOT:-/usr/local/share/dotnet}"
export DOTNET_ROOT

install_dotnet() {
  if command -v dotnet >/dev/null 2>&1 && dotnet --version | grep -qE '^10\.'; then
    echo "dotnet уже установлен: $(dotnet --version)"
    return 0
  fi
  echo "Установка .NET SDK 10.0 (channel 10.0) в ${DOTNET_ROOT}"
  curl -fsSL https://dot.net/v1/dotnet-install.sh -o /tmp/dotnet-install.sh
  chmod +x /tmp/dotnet-install.sh
  sudo mkdir -p "$DOTNET_ROOT"
  sudo /tmp/dotnet-install.sh --channel 10.0 --install-dir "$DOTNET_ROOT"
  sudo ln -sf "$DOTNET_ROOT/dotnet" /usr/local/bin/dotnet
}

ensure_node() {
  if command -v node >/dev/null 2>&1; then
    echo "node: $(node --version)"
    return 0
  fi
  echo "::error::node не найден в образе — добавь Node в Dockerfile или base image"
  exit 1
}

install_dotnet
ensure_node
export PATH="/usr/local/bin:${DOTNET_ROOT}:${PATH}"

echo "dotnet: $(dotnet --version)"

dotnet restore csharp/DivOS.sln
dotnet build csharp/DivOS.sln -c Release --no-restore -v minimal

echo "cloud-agent-install: готово"