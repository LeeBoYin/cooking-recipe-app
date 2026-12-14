#!/bin/bash
# 第 5 步：複製照片等檔案，逐檔比對內容。舊專案只讀。可以重跑，一樣的檔案會略過。
source "$(dirname "$0")/lib.sh"
new_ref >/dev/null
step "複製檔案"
list="$(old_sql -tA -c "select coalesce(json_agg(json_build_object('bucket', bucket_id, 'name', name, 'type', metadata->>'mimetype', 'cache', metadata->>'cacheControl')), '[]') from storage.objects")"
OLD_URL="$(api_url old)" OLD_KEY="$(api_key old service)" NEW_URL="$(api_url new)" NEW_KEY="$(api_key new service)" \
  node "${HERE}/copy-files.mjs" <<<"${list}" || die "有檔案沒搬成功，重跑一次。"
ok "全部檔案內容一致"
echo
echo "下一步：正式切換跑 bash scripts/tokyo/7-go-live.sh；排練跑 bash scripts/tokyo/6-freeze.sh new，再跑 8-verify.sh"
