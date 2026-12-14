#!/bin/bash
# 第 1 步：在東京開新的正式專案（免費方案），記下代號與連線主機。可以重跑。
# 開之前要先在後台暫停測試專案（免費方案最多 2 個啟用中的專案）。
source "$(dirname "$0")/lib.sh"
mkdir -p "${STATE}"

step "專案"
if [ -s "${STATE}/new-ref" ]; then
  ref="$(new_ref)"
  ok "之前已經開好：${ref}"
else
  list="$(supabase projects list --output-format json 2>/dev/null)" || die "supabase login 之後再跑。"
  ref="$(echo "${list}" | jq -r --arg n "${NEW_NAME}" '[.. | objects | select(.name? == $n)][0] | (.ref // .id // empty)')"
  if [ -z "${ref}" ]; then
    confirm "要在東京（ap-northeast-1）開一個新的免費專案「${NEW_NAME}」。" "開專案"
    password="$(openssl rand -base64 33 | tr -dc 'A-Za-z0-9' | cut -c1-32)"
    kc_set "${KC}" new-db "${password}"
    supabase projects create "${NEW_NAME}" --org-id "${ORG_ID}" --region ap-northeast-1 --db-password "${password}" --yes >/dev/null ||
      die "開專案失敗，原因看上面 CLI 的訊息。如果是專案數量上限，確認測試專案已暫停。"
    ref="$(supabase projects list --output-format json 2>/dev/null | jq -r --arg n "${NEW_NAME}" '[.. | objects | select(.name? == $n)][0] | (.ref // .id // empty)')"
    [ -n "${ref}" ] || die "開了但查不到代號，到後台確認後重跑。"
  else
    kc_get "${KC}" new-db >/dev/null || die "專案已經在了，但 Keychain 沒有密碼。到後台重設密碼，再執行：security add-generic-password -U -s ${KC} -a new-db -w"
  fi
  echo "${ref}" >"${STATE}/new-ref"
  ok "東京專案代號：${ref}"
fi

step "等專案開好"
for i in $(seq 1 60); do
  status="$(supabase projects list --output-format json 2>/dev/null | jq -r --arg r "${ref}" '[.. | objects | select((.ref? // .id?) == $r)][0].status // empty')"
  [ "${status}" = "ACTIVE_HEALTHY" ] && break
  echo "  目前：${status:-查詢中}，10 秒後再看"
  sleep 10
done
[ "${status}" = "ACTIVE_HEALTHY" ] || die "等太久了，稍後重跑這個腳本。"
ok "ACTIVE_HEALTHY"

step "取得連線主機（Session pooler）"
# 在另一個資料夾 link，不動專案資料夾目前 link 的對象
work="${STATE}/work"
mkdir -p "${work}/supabase"
cp "${REPO}/supabase/config.toml" "${work}/supabase/"
SUPABASE_DB_PASSWORD="$(kc_get "${KC}" new-db)" supabase link --project-ref "${ref}" --workdir "${work}" >/dev/null 2>&1 || true
url="$(cat "${work}/supabase/.temp/pooler-url" 2>/dev/null || true)"
if [ -z "${url}" ]; then
  echo "  到後台 → 東京專案 → Connect → Session pooler，複製連線字串貼上（不用填密碼）："
  read -r url
fi
host="$(printf '%s' "${url}" | sed -E 's#^.*@([^:/]+).*$#\1#')"
case "${host}" in *.pooler.supabase.com) ;; *) die "看不懂這個主機：${host}" ;; esac
echo "${host}" >"${STATE}/new-pooler-host"
new_sql -tA -c "select 'ok'" >/dev/null || die "連不到新資料庫，檢查密碼。"
ok "連得到：${host}"
echo
echo "下一步：bash scripts/tokyo/2-deploy.sh"
