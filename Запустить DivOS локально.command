#!/bin/bash
# Двойной клик в Finder → локальный Blazor-сервер (аналог .cmd в Windows).
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR/csharp/DivOS.Web"

URL="http://localhost:5069"

echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo "  DivOS — локальный сервер"
echo "  $URL"
echo "  Остановка: Ctrl+C или закройте окно Terminal"
echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
echo

if ! command -v dotnet >/dev/null 2>&1; then
  echo "Ошибка: в PATH нет dotnet."
  echo "Установите .NET SDK 10 (см. global.json в репозитории)."
  read -r -p "Enter, чтобы закрыть… "
  exit 1
fi

# Браузер через пару секунд, если dotnet ещё не открыл сам (launchSettings → launchBrowser).
(sleep 4 && open "$URL" 2>/dev/null) &

dotnet run --launch-profile http
STATUS=$?

echo
if [[ $STATUS -ne 0 ]]; then
  echo "Сервер завершился с кодом $STATUS."
fi
read -r -p "Enter, чтобы закрыть… "
exit "$STATUS"