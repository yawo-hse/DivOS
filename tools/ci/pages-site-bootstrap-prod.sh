#!/usr/bin/env bash
# Если на pages-site ещё нет prod- корня (только preview/*), собрать prod из текущего checkout.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

REPO="${GITHUB_REPOSITORY:?}"
TOKEN="${GITHUB_TOKEN:?}"
BRANCH=pages-site
auth="https://x-access-token:${TOKEN}@github.com/${REPO}.git"

if ! git ls-remote --heads "$auth" "$BRANCH" | grep -q .; then
  echo "pages-site: ветки нет — bootstrap пропущен"
  exit 0
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
git clone --depth 1 -b "$BRANCH" "$auth" "$work/site"

if [ -f "$work/site/index.html" ] && [ -f "$work/site/csharp/index.html" ]; then
  echo "pages-site: prod-корень уже есть"
  exit 0
fi

echo "pages-site: bootstrap prod из текущего дерева"
staging="$(mktemp -d)"
trap 'rm -rf "$work" "$staging"' EXIT
chmod +x tools/ci/pages-assemble.sh
label="bootstrap-${GITHUB_RUN_NUMBER:-local}"
./tools/ci/pages-assemble.sh "$staging" "/DivOS/csharp/" "$label" 0
rsync -a "$staging"/ "$work/site/"
touch "$work/site/.nojekyll"

cd "$work/site"
git add -A
git -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com \
  commit -m "bootstrap prod root on pages-site"
git push "$auth" "$BRANCH"