#!/bin/bash
# 檢查東京專案。排練與正式切換後都可以跑。
source "$(dirname "$0")/lib.sh"
new_ref >/dev/null
fail=0
bad() { echo "  [不對] $*"; fail=1; }
same() { # same "名稱" SQL
  local a b
  a="$(old_sql -tA -c "$2")"
  b="$(new_sql -tA -c "$2")"
  if [ "${a}" = "${b}" ]; then ok "$1：${b}"; else bad "$1：舊 ${a}、東京 ${b}"; fi
}

step "資料"
same "使用者" "select count(*) from auth.users"
same "料理紀錄" "select count(*) from public.cooks"
same "照片" "select count(*) from public.photos"
# 檔案只要求舊的都在。排練、試登入留下的多餘檔案不影響使用
files_sql="select bucket_id || '/' || name from storage.objects"
old_files="$(old_sql -tA -c "${files_sql}" | LC_ALL=C sort)"
new_files="$(new_sql -tA -c "${files_sql}" | LC_ALL=C sort)"
missing="$(LC_ALL=C comm -23 <(printf '%s\n' "${old_files}") <(printf '%s\n' "${new_files}") | grep -c . || true)"
extra="$(LC_ALL=C comm -13 <(printf '%s\n' "${old_files}") <(printf '%s\n' "${new_files}") | grep -c . || true)"
if [ "${missing}" = 0 ]; then ok "檔案：舊的都在（東京多 ${extra} 個）"; else bad "檔案：東京少了 ${missing} 個"; fi
left="$(new_sql -tA <<SQL
select coalesce(string_agg(format('%s.%s', c.table_name, c.column_name), ', '), '')
from information_schema.columns c
join information_schema.tables t using (table_schema, table_name)
where c.table_schema = 'public' and t.table_type = 'BASE TABLE' and c.data_type in ('text', 'jsonb')
  and (xpath('/row/n/text()', query_to_xml(format('select count(*) n from %I.%I where %I::text like %L',
        c.table_schema, c.table_name, c.column_name, '%${OLD_REF}%'), false, true, '')))[1]::text::int > 0;
SQL
)"
if [ -z "${left}" ]; then ok "沒有留下舊專案的網址"; else bad "這些欄位還有舊專案代號：${left}"; fi

step "登入"
settings() { curl -s -m 20 -H "apikey: $(api_key "$1" publishable)" "$(api_url "$1")/auth/v1/settings" | jq -S '{external, disable_signup, mailer_autoconfirm}'; }
a="$(settings old)"
b="$(settings new)"
if [ "${a}" = "${b}" ]; then ok "登入方式一致"; else bad "登入方式不同（< 舊、> 東京）"; diff <(echo "${a}") <(echo "${b}") || true; fi
# 沒受邀的人註冊要被擋下（before_user_created hook）。萬一沒擋住，立刻刪掉這個帳號
email="hook-check-$(openssl rand -hex 6)@tsu-siann.today"
body="$(curl -s -m 30 -w '\n%{http_code}' -H "apikey: $(api_key new publishable)" -H 'content-type: application/json' \
  "$(api_url new)/auth/v1/signup" -d "{\"email\":\"${email}\",\"password\":\"$(openssl rand -base64 24)\"}")"
if [ "$(echo "${body}" | tail -1)" -ge 400 ] && [ "$(new_sql -tA -c "select count(*) from auth.users where email = '${email}'")" = 0 ]; then
  ok "沒受邀的人註冊不了（HTTP $(echo "${body}" | tail -1)）"
else
  new_sql -c "delete from auth.users where email = '${email}'" >/dev/null || true
  bad "沒受邀的人註冊得進去！檢查 Auth → Hooks 的 before_user_created"
fi

step "排程與背景工作"
jobs="$(new_sql -tA -c "select count(*) from cron.job where active")"
if [ "${jobs}" = 5 ]; then ok "5 個排程啟用中"; else bad "啟用中的排程有 ${jobs} 個，應該是 5 個"; fi
if new_is_live; then
  same_vault="$(new_sql -tA -c "select count(*) from vault.secrets where name in ('background_jobs_token','background_jobs_url','push_url')")"
  if [ "${same_vault}" = 3 ]; then ok "Vault 3 筆"; else bad "Vault 只有 ${same_vault} 筆"; fi
  errors="$(new_sql -tA -c "select count(*) from net._http_response where created > now() - interval '10 minutes' and status_code is distinct from 200")"
  if [ "${errors}" = 0 ]; then ok "最近 10 分鐘的函式呼叫沒有錯誤"; else bad "最近 10 分鐘有 ${errors} 次函式呼叫失敗"; fi
else
  warn "還沒正式啟用，略過 Vault（排練時是正常的）"
fi

step "API 回應時間（從這台電腦）"
for t in old new; do
  key="$(api_key "${t}" publishable)"
  curl -s -o /dev/null -H "apikey: ${key}" "$(api_url "${t}")/auth/v1/health"
  echo "  ${t}: $(curl -s -o /dev/null -w '%{time_total}' -H "apikey: ${key}" "$(api_url "${t}")/auth/v1/health") 秒"
done

echo
if [ "${fail}" = 0 ]; then echo "全部通過。"; else echo "有項目不對，回到對話給 Claude 看。"; exit 1; fi
