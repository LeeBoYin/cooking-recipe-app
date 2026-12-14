#!/bin/bash
# 退回舊專案：解除凍結、恢復排程、停掉東京專案的派發、GitHub 的秘密換回舊的。
# 東京專案在切換後收到的資料不會自己回到舊專案。
# Netlify 的兩個環境變數要手動改回舊值，換代號的 PR 要 revert。
source "$(dirname "$0")/lib.sh"
confirm "要退回新加坡的舊專案。" "退回"

step "舊專案恢復"
old_sql -f "${HERE}/unfreeze.sql" >/dev/null
old_sql -c "select cron.alter_job(jobid, active := true) from cron.job" >/dev/null
ok "可以寫入了，排程已啟用"

if [ -s "${STATE}/new-ref" ] || [ -n "${TEST}" ]; then
  step "停掉東京專案的派發"
  new_sql -c "select cron.alter_job(jobid, active := false) from cron.job" >/dev/null
  new_sql -c "delete from vault.secrets where name in ('background_jobs_token','background_jobs_url','push_url')" >/dev/null
  ok "東京不會再推播或跑背景工作"
fi

step "GitHub 的秘密設定"
if [ -z "${TEST}" ]; then
  printf '%s' "$(kc_get tsu-siann-backup prod-db)" | gh secret set SUPABASE_DB_PASSWORD_PRODUCTION
  token="$(openssl rand -hex 32)"
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
  trap 'rm -rf "${tmp}"' EXIT
  printf 'MAINTENANCE_TOKEN=%s\n' "${token}" >"${tmp}/secrets.env"
  supabase secrets set --env-file "${tmp}/secrets.env" --remote="${OLD_REF}" --yes >/dev/null
  printf '%s' "${token}" | gh secret set MAINTENANCE_TOKEN_PRODUCTION
fi
echo
echo "還要手動做：Netlify 的 VITE_SUPABASE_URL、VITE_SUPABASE_PUBLISHABLE_KEY 改回舊值並重新部署。"
