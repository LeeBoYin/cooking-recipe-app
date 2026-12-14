#!/bin/bash
# 正式切換第一步：舊專案停排程、凍結寫入（看得到、不能新增修改）。用 rollback.sh 解除。
#   bash scripts/tokyo/6-freeze.sh        凍結舊的正式專案
#   bash scripts/tokyo/6-freeze.sh new    排練用：在東京專案上試凍結，看完立刻解除
source "$(dirname "$0")/lib.sh"
target="${1:-old}"
case "${target}" in old | new) ;; *) die "用法：6-freeze.sh [new]" ;; esac

# 在資料庫裡確認：每張表都有啟用中的凍結觸發器，而且一句改不到任何資料的更新會被擋。
# 觸發器掛在資料表上，API、RPC、Edge Functions 的寫入都會經過。
# 不用 API 試寫：雲端的 service_role 沒有寫資料表的權限，只會拿到「沒權限」。
probe() {
  local missing out
  missing="$("$1_sql" -tA <<'SQL'
select count(*) from pg_tables t
where t.schemaname in ('public', 'private')
  and not exists (select 1 from pg_trigger g
    where g.tgrelid = format('%I.%I', t.schemaname, t.tablename)::regclass
      and g.tgname = 'zz_migration_freeze' and g.tgenabled <> 'D');
SQL
)"
  [ "${missing}" = 0 ] || return 1
  out="$("$1_sql" -c "update public.user_profiles set user_id = user_id where false" 2>&1 || true)"
  grep -q '系統搬家中' <<<"${out}"
}

if [ "${target}" = old ]; then
  confirm "要凍結舊的正式專案：從現在起，使用者不能新增或修改任何東西。" "凍結正式站"
  old_sql -c "select cron.alter_job(jobid, active := false) from cron.job" >/dev/null
  ok "排程已停"
else
  new_is_live && die "東京專案已經正式啟用，不能拿來試。"
fi
"${target}_sql" -f "${HERE}/freeze.sql"
if probe "${target}"; then
  ok "寫入已經擋下"
else
  if [ "${target}" = new ]; then die "試凍結沒有通過，回到對話給 Claude 看。"; fi
  die "凍結裝上了，但寫入沒有被擋。先跑 bash scripts/tokyo/rollback.sh，再找 Claude。"
fi
if [ "${target}" = new ]; then
  new_sql -f "${HERE}/unfreeze.sql" >/dev/null
  ok "試完了，東京專案的凍結已解除"
else
  echo
  echo "下一步：4-copy-data.sh → 5-copy-files.sh → 7-go-live.sh"
fi
