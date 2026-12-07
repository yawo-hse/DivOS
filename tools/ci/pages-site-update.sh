#!/usr/bin/env bash
# Обновляет ветку pages-site (прод + preview/*). Нужен GITHUB_TOKEN с contents:write.
#   pages-site-update.sh <src_dir> <dest_subpath> [commit_message]
# Примеры:
#   pages-site-update.sh . . "prod main $SHA"
#   pages-site-update.sh preview/fast preview/fast "preview/fast $SHA"
set -euo pipefail

SRC_DIR="${1:?src_dir}"
DEST_SUB="${2:?dest_subpath}"
MSG="${3:-pages-site update}"
REPO="${GITHUB_REPOSITORY:?}"
TOKEN="${GITHUB_TOKEN:?}"
BRANCH=pages-site

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
auth="https://x-access-token:${TOKEN}@github.com/${REPO}.git"

if git ls-remote --heads "$auth" "$BRANCH" | grep -q .; then
  git clone --depth 1 -b "$BRANCH" "$auth" "$work/site"
else
  mkdir -p "$work/site"
  git -C "$work/site" init -q
  git -C "$work/site" checkout -b "$BRANCH"
fi

if [ "$DEST_SUB" = "." ]; then
  DEST="$work/site"
  rsync -a --delete --exclude .git "$SRC_DIR"/ "$DEST/"
else
  DEST="$work/site/$DEST_SUB"
  mkdir -p "$DEST"
  rsync -a --delete "$SRC_DIR"/ "$DEST/"
fi

touch "$work/site/.nojekyll"

cd "$work/site"
git add -A
if git diff --staged --quiet; then
  echo "pages-site: нет изменений"
  exit 0
fi

git -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com \
  commit -m "$MSG"
git push "$auth" "$BRANCH"

echo "pages-site: pushed ($DEST_SUB)"