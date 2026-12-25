#!/usr/bin/env bash
# Собирает дерево сайта для GitHub Pages: publish WASM в подпапку csharp/, base href, cache-bust.
# Использование:
#   pages-assemble.sh <tree_root> <base_href> <build_label> <merge_pr>
# tree_root: "." для продакшена или "preview/fast" для превью.
set -euo pipefail

TREE_ROOT="${1:?tree_root}"
BASE_HREF="${2:?base_href}"
BUILD_LABEL="${3:?build_label}"
MERGE_PR="${4:-0}"

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

mkdir -p "$TREE_ROOT"

# PAGES_ASSEMBLE_SKIP_PUBLISH=1 — переиспользовать уже готовый /tmp/divos-wasm
# (ci-csharp: эмуляция дерева Pages для boot-probe без второго publish).
if [ "${PAGES_ASSEMBLE_SKIP_PUBLISH:-0}" != "1" ]; then
  dotnet publish csharp/DivOS.Web/DivOS.Web.csproj -c Release -o /tmp/divos-wasm \
    -p:InformationalVersion="0.1.0+${BUILD_LABEL}"
fi

wasm_root=/tmp/divos-wasm/wwwroot
test -f "$wasm_root/index.html"
test -f "$wasm_root/_framework/blazor.webassembly.js"
find "$wasm_root/_framework" -name 'DivOS.Core*.wasm' | grep -q .
if find "$wasm_root" \( -name '*.br' -o -name '*.gz' \) | grep -q .; then
  echo "В publish остались .br/.gz — Pages не отдаёт для них Content-Encoding."
  find "$wasm_root" \( -name '*.br' -o -name '*.gz' \)
  exit 1
fi

CSHARP_DIR="$TREE_ROOT/csharp"
rm -rf "$CSHARP_DIR"
mkdir -p "$CSHARP_DIR"
cp -a "$wasm_root"/. "$CSHARP_DIR/"

export BUILD_LABEL MERGE_PR BASE_HREF CSHARP_DIR
python3 - <<'PY'
from pathlib import Path
import re
import json
import os

csharp_dir = Path(os.environ["CSHARP_DIR"])
path = csharp_dir / "index.html"
text = path.read_text(encoding="utf-8")
old = '<base href="/" />'
base = os.environ["BASE_HREF"]
new = f'<base href="{base}" />'
if old not in text:
    raise SystemExit('В index.html нет <base href="/" />')
text = text.replace(old, new, 1)
build = os.environ.get("BUILD_LABEL", "dev")
merge = int(os.environ.get("MERGE_PR", "0") or "0")
if 'content="dev"' not in text or "css/app.css?v=dev" not in text:
    raise SystemExit("В index.html нет плейсхолдеров dev для cache-bust")
text = text.replace('content="dev"', f'content="{build}"', 1)
text = text.replace("css/app.css?v=dev", f"css/app.css?v={build}", 1)
path.write_text(text, encoding="utf-8")
(csharp_dir / "build.json").write_text(
    json.dumps({"id": build, "pr": merge}, ensure_ascii=False) + "\n",
    encoding="utf-8",
)
ver = re.compile(r"\?v=[\w.-]+")
for jsdir in (Path("js"), csharp_dir / "js"):
    if not jsdir.is_dir():
        continue
    for fp in jsdir.rglob("*.js"):
        raw = fp.read_text(encoding="utf-8")
        bumped = ver.sub(f"?v={build}", raw)
        bumped = bumped.replace("RAGDOLL_BUILD = 'dev'", f"RAGDOLL_BUILD = '{build}'")
        if bumped != raw:
            fp.write_text(bumped, encoding="utf-8")
stripped = re.sub(r"<!--.*?-->", "", path.read_text(encoding="utf-8"), flags=re.S)
if new not in stripped or old in stripped:
    raise SystemExit("base href для Pages не подменился")
PY

find "$CSHARP_DIR" -type d \( -name bin -o -name obj \) -prune -exec rm -rf {} + 2>/dev/null || true

# Статика для превью (поддерево): корень репозитория + редирект, кроме csharp/ (собран выше).
if [ "$TREE_ROOT" != "." ]; then
  for item in index.html js css assets audio .nojekyll README.md; do
    if [ -e "$item" ]; then
      cp -a "$item" "$TREE_ROOT/"
    fi
  done
  touch "$TREE_ROOT/.nojekyll"
fi

if [ "$TREE_ROOT" = "." ]; then
  test -f .nojekyll || : > .nojekyll
fi

echo "pages-assemble: готово $TREE_ROOT ($BUILD_LABEL)"