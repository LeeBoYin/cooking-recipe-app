#!/bin/sh
# Netlify 的 ignore 指令（netlify.toml 的 [build] ignore）：決定這次要不要 build。
# 結束代碼 0＝跳過，1＝照常 build。
# 只有改到會進前端成品的檔案才 build；只改文件、資料庫、Edge Functions、腳本、CI 的提交不 build，省建置時間。
# 拿不到可以比的上一次 build（第一次、快取清掉、同一個 commit 重跑）時一律照常 build。
set -u

# 會影響前端成品的路徑：前端、共用套件、Netlify 的 edge functions 與設定、相依套件與共用的 TypeScript 設定
PATHS="apps/web packages netlify netlify.toml package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json"

prev="${CACHED_COMMIT_REF:-}"
cur="${COMMIT_REF:-}"

if [ -z "$prev" ] || [ -z "$cur" ] || [ "$prev" = "$cur" ]; then
  echo "沒有上一次 build 的 commit 可以比，照常 build"
  exit 1
fi

if ! git cat-file -e "${prev}^{commit}" 2>/dev/null; then
  echo "找不到上一次 build 的 commit，照常 build"
  exit 1
fi

# shellcheck disable=SC2086 # PATHS 要拆成多個參數
if git diff --quiet "$prev" "$cur" -- $PATHS; then
  echo "前端沒有改動，跳過這次 build"
  exit 0
fi

echo "前端有改動，照常 build"
exit 1
