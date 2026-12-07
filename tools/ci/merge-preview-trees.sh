#!/usr/bin/env bash
# Подмешивает preview/fast и preview/green с ветки pages-site в текущую рабочую копию.
set -euo pipefail
cd "$(dirname "$0")/../.."

git fetch origin pages-site 2>/dev/null || { echo "pages-site ещё нет — превью пропущены"; exit 0; }

for p in preview/fast preview/green; do
  if git ls-tree -d "origin/pages-site" "$p" | grep -q .; then
    mkdir -p "$(dirname "$p")"
    git archive "origin/pages-site" "$p" | tar -x -C .
    echo "merged $p from pages-site"
  fi
done