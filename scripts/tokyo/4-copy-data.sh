#!/bin/bash
# 第 4 步：清空東京專案的資料，灌入舊的正式資料。舊專案只讀。可以重跑（正式啟用之後會拒絕）。
source "$(dirname "$0")/lib.sh"
ref="$(new_ref)"
new_is_live && die "東京專案已經正式啟用，不能再清空。"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
trap 'rm -rf "${tmp}"' EXIT

# 要搬的表：public 全部，加上帳號的三張。登入中的工作階段不搬（大家本來就要重新登入）；
# storage 不搬資料列，照片上傳時會自己建立。
tables_sql="select format('%I.%I', schemaname, tablename) from pg_tables where schemaname = 'public'
  union all select unnest(array['auth.users', 'auth.identities', 'auth.mfa_factors']) order by 1"

step "匯出舊資料"
old_sql -tA -c "${tables_sql}" >"${tmp}/tables"
# pg_dump 會對互相參照的表發警告（灌入時已停用外鍵檢查），失敗時才把訊息印出來
dump() {
  (use_old; "${PG_BIN}/pg_dump" --data-only --quote-all-identifiers "$@" 2>"${tmp}/dump.err") || { cat "${tmp}/dump.err" >&2; die "匯出失敗。"; }
}
dump -n public -f "${tmp}/public.sql"
dump -t auth.users -t auth.identities -t auth.mfa_factors -f "${tmp}/auth.sql"
ok "$(wc -l <"${tmp}/tables" | tr -d ' ') 張表，$(du -ch "${tmp}"/*.sql | tail -1 | awk '{print $1}')"

step "清空東京專案並灌入（一次全部成功或全部不做）"
confirm "要清空東京專案 ${ref} 的資料，再灌入舊資料。" "清空東京"
list="$(paste -sd, "${tmp}/tables")"
new_url="$(api_url new)"
# 要先停用觸發器再清空：操作紀錄表有「不可刪改」的保護
new_sql --single-transaction \
  -c "set client_min_messages = warning" \
  -c "set session_replication_role = replica" \
  -c "truncate table ${list} cascade" \
  -f "${HERE}/checks-drop.sql" \
  -f "${tmp}/auth.sql" \
  -f "${tmp}/public.sql" \
  -f "${HERE}/checks-restore.sql" \
  -c "update public.ancestors set thumbnail_url = replace(thumbnail_url, '$(api_url old)', '${new_url}') where thumbnail_url like '$(api_url old)%'" >/dev/null
ok "灌入完成"

step "比對筆數"
count_sql="$(awk '{printf "%sselect %c%s%c, count(*) from %s", (NR>1?" union all ":""), 39, $0, 39, $0}' "${tmp}/tables") order by 1"
old_sql -tA -c "${count_sql}" >"${tmp}/old.count"
new_sql -tA -c "${count_sql}" >"${tmp}/new.count"
if diff "${tmp}/old.count" "${tmp}/new.count" >/dev/null; then
  ok "全部一致（auth.users $(grep '^auth.users|' "${tmp}/new.count" | cut -d'|' -f2) 人）"
else
  diff "${tmp}/old.count" "${tmp}/new.count" || true
  [ "$(old_sql -tA -c "select count(*) from pg_trigger where tgname = 'zz_migration_freeze'")" = 0 ] ||
    die "舊專案已經凍結，筆數卻不一致。不要往下做，回到對話給 Claude 看。"
  warn "舊專案還在使用，差幾筆是正常的；正式切換（凍結後）一定要完全一致。"
fi
echo
echo "下一步：bash scripts/tokyo/5-copy-files.sh"
