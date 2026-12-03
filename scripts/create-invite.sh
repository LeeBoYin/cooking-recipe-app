#!/usr/bin/env bash
# 在本機資料庫產生一筆邀請，印出原始 token（只此一次，資料庫只存雜湊）。
# 用法：scripts/create-invite.sh [備註] [方案 free|plus]
# 邀請不綁 email：誰拿到連結都能用 Google 帳號註冊；這裡發的不占任何人的名額。
# 需要本機資料庫已啟動（pnpm db:start），以及 psql 或 docker；只連本機，不碰測試或正式專案。
# 正式發邀請走管理後台，朋友之間走「我 → 好友 → 邀請朋友」。
set -euo pipefail

note="${1:-}"
plan="${2:-free}"
db_url="${LOCAL_DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

case "$db_url" in
  *127.0.0.1*|*localhost*) ;;
  *) echo "只能對本機資料庫使用" >&2; exit 1 ;;
esac

# 沒有 psql 時，用本機資料庫的容器裡的 psql
if command -v psql >/dev/null; then
  run_psql=(psql "$db_url")
else
  run_psql=(docker exec -i supabase_db_cooking-recipe-app psql -U postgres -d postgres)
fi

"${run_psql[@]}" -v ON_ERROR_STOP=1 -At \
  -v note="$note" -v plan="$plan" <<'SQL'
select 'invite_id=' || invite_id || E'\ntoken=' || token || E'\nexpires_at=' || expires_at
from public.create_invite(private.uuid_v7(), nullif(:'note', ''), :'plan');
SQL
