#!/bin/bash
# 正式切換：東京專案開始派發背景工作與推播，GitHub 的部署秘密換成東京的。
# 在 4、5 都跑完、凍結中才執行。之後不能再跑 4-copy-data.sh。
source "$(dirname "$0")/lib.sh"
ref="$(new_ref)"
url="$(api_url new)"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
trap 'rm -rf "${tmp}"' EXIT

[ "$(old_sql -tA -c "select count(*) from pg_trigger where tgname = 'zz_migration_freeze'")" != 0 ] ||
  die "舊專案沒有凍結。先跑 6-freeze.sh，再重跑 4、5。"
if [ -z "${TEST}" ]; then
  names="$(supabase secrets list --remote="${ref}" --output-format json 2>/dev/null | jq -r '.secrets[].name')"
  echo "${names}" | grep -qx ANTHROPIC_API_KEY || die "東京專案還沒有 ANTHROPIC_API_KEY，重跑 2-deploy.sh 補上。"
fi
confirm "要讓東京專案 ${ref} 正式啟用。" "啟用東京"

step "通行證"
jobs="$(openssl rand -hex 32)"
maintenance="$(openssl rand -hex 32)"
printf 'BACKGROUND_JOBS_TOKEN=%s\nMAINTENANCE_TOKEN=%s\n' "${jobs}" "${maintenance}" >"${tmp}/secrets.env"
[ -n "${TEST}" ] || supabase secrets set --env-file "${tmp}/secrets.env" --remote="${ref}" --yes >/dev/null
new_sql -tA >/dev/null <<SQL
with wanted(name, value) as (values
  ('background_jobs_token', '${jobs}'),
  ('background_jobs_url', '${url}/functions/v1/background-jobs'),
  ('push_url', '${url}/functions/v1/push'))
select case when s.id is null then vault.create_secret(w.value, w.name)::text
  else vault.update_secret(s.id, w.value)::text end
from wanted w left join vault.secrets s on s.name = w.name;
SQL
new_sql -c "select cron.alter_job(jobid, active := true) from cron.job" >/dev/null
ok "Vault 與排程已就緒"

step "GitHub 的秘密設定"
if [ -z "${TEST}" ]; then
  printf '%s' "${maintenance}" | gh secret set MAINTENANCE_TOKEN_PRODUCTION
  printf '%s' "$(kc_get "${KC}" new-db)" | gh secret set SUPABASE_DB_PASSWORD_PRODUCTION
fi

echo
echo "接著手動做："
echo "1. Netlify → 環境變數（Production 那一格）："
echo "   VITE_SUPABASE_URL=${url}"
echo "   VITE_SUPABASE_PUBLISHABLE_KEY=$(api_key new publishable)"
echo "2. 合併換專案代號的 PR（Netlify 會重新 build）"
echo "3. bash scripts/tokyo/8-verify.sh"
