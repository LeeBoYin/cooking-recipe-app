#!/bin/bash
# 第 2 步：把東京專案建成和正式專案一樣：資料表、字典、Edge Functions、秘密設定。可以重跑。
source "$(dirname "$0")/lib.sh"
ref="$(new_ref)"
cd "${REPO}"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
trap 'rm -rf "${tmp}"' EXIT

step "migration 版本要和舊的正式專案一樣"
old_sql -tA -c "select version from supabase_migrations.schema_migrations order by 1" >"${tmp}/old"
ls supabase/migrations/*.sql | sed -E 's#.*/([0-9]+)_.*#\1#' | sort >"${tmp}/repo"
diff "${tmp}/old" "${tmp}/repo" >/dev/null || die "repo 的 migration 和正式專案不一致。切到最新的 main 再跑。（< 只在正式專案，> 只在 repo）
$(diff "${tmp}/old" "${tmp}/repo" || true)"
ok "$(wc -l <"${tmp}/repo" | tr -d ' ') 個，一致"
confirm "要部署到東京專案 ${ref}（不是舊的正式專案）。" "部署"

step "資料表與權限"
supabase db push --remote="${ref}" --password "$(kc_get "${KC}" new-db)" --yes
bash "${HERE}/align-grants.sh"

step "字典"
node scripts/dictionaries-sql.ts >"${tmp}/dict.sql"
new_sql -f "${tmp}/dict.sql" >/dev/null
ok "匯入完成"

step "Edge Functions"
supabase functions deploy --yes --prune --remote="${ref}"

step "秘密設定"
echo "貼上 VAPID 私鑰，按 Enter（畫面不會顯示）："
IFS= read -rs private
private="$(printf '%s' "${private}" | sed -E 's/^.*VAPID_PRIVATE_KEY=//' | tr -d "[:space:]\"'")"
[ "$(digest "${private}")" = "$(secret_digest "${OLD_REF}" VAPID_PRIVATE_KEY)" ] || die "和正式站的私鑰不一致。"
# 公鑰由私鑰算出來，不用另外找
public="$(printf '%s' "${private}" | node -e 'const c=require("node:crypto").createECDH("prime256v1");c.setPrivateKey(require("node:fs").readFileSync(0,"utf8"),"base64url");process.stdout.write(c.getPublicKey().toString("base64url"))')"
[ "$(digest "${public}")" = "$(secret_digest "${OLD_REF}" VAPID_PUBLIC_KEY)" ] || die "算出來的公鑰和正式站不一致。"
ok "VAPID 一致"
echo "貼上給東京專案的 ANTHROPIC_API_KEY（Claude Console 新開一把），按 Enter（畫面不會顯示；直接按 Enter 先跳過）："
IFS= read -rs anthropic
printf 'VAPID_PRIVATE_KEY=%s\nVAPID_PUBLIC_KEY=%s\n' "${private}" "${public}" >"${tmp}/secrets.env"
if [ -n "${anthropic}" ]; then
  printf 'ANTHROPIC_API_KEY=%s\n' "$(printf '%s' "${anthropic}" | tr -d '[:space:]')" >>"${tmp}/secrets.env"
else
  warn "先跳過 ANTHROPIC_API_KEY。正式切換前要重跑這個腳本補上。"
fi
supabase secrets set --env-file "${tmp}/secrets.env" --remote="${ref}" --yes >/dev/null
ok "已設定（兩個 TOKEN 在正式啟用時才產生）"

step "函式拿得到的金鑰"
names="$(supabase secrets list --remote="${ref}" --output-format json 2>/dev/null | jq -r '.secrets[].name')"
for n in SUPABASE_URL SUPABASE_SERVICE_ROLE_KEY SUPABASE_ANON_KEY; do
  if echo "${names}" | grep -qx "${n}"; then ok "${n}"; else warn "沒有 ${n}：函式要先改成讀新式金鑰才能用，告訴 Claude。"; fi
done

echo
echo "下一步：到後台設定 Auth（照搬家文件的表），再跑 bash scripts/tokyo/3-compare.sh"
