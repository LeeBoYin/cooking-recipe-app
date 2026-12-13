#!/bin/bash
# 還原演練：把一份備份灌進「暫時的本機 Supabase」，比對各表筆數，然後整套刪掉。
# 用另一個 project_id 和另一組 port，不碰開發用的本機資料庫，也不會連到正式或測試專案。
# 只印筆數，不印任何內容。
#
# 用法：bash scripts/backup-restore-drill.sh [備份檔] [--keep]
#   不給備份檔就用最新的一份。--keep：比對完不刪，可以自己連進去查（查完照提示刪掉）。
# 需要 OrbStack、Supabase CLI、postgresql@17。在專案資料夾裡跑（結構用 repo 的 migration 建）。
# 要相容 macOS 內建的 bash 3.2：中文前面的變數一律寫 ${var}。
set -euo pipefail
umask 077
export LANG="zh_TW.UTF-8" LC_CTYPE="UTF-8"
export PATH="${PATH}:${HOME}/.orbstack/bin"

REPO="$(cd "$(dirname "$0")/.." && pwd)"
BACKUP_DIR="${TSU_BACKUP_DIR:-${HOME}/Backups/tsu-siann}"
PG_BIN="${TSU_BACKUP_PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
DRILL_ID="tsu-siann-drill"
DB_PORT=55322
# 本機 Supabase 固定的預設帳密，不是秘密
export PGHOST=127.0.0.1 PGPORT="${DB_PORT}" PGUSER=postgres PGDATABASE=postgres PGPASSWORD=postgres PGSSLMODE=disable

die() {
  echo "$*" >&2
  exit 1
}

dump=""
keep=""
for arg in "$@"; do
  case "${arg}" in
    --keep) keep=1 ;;
    *) dump="${arg}" ;;
  esac
done
if [ -z "${dump}" ]; then
  for f in "${BACKUP_DIR}/tsu-siann-prod-"*.dump; do
    [ -e "${f}" ] && dump="${f}"
  done
fi
[ -f "${dump}" ] || die "找不到備份檔。"
docker info >/dev/null 2>&1 || die "先打開 OrbStack。"
command -v supabase >/dev/null || die "找不到 Supabase CLI。"
[ -x "${PG_BIN}/pg_restore" ] || die "先安裝：brew install postgresql@17"

work="$(mktemp -d "${TMPDIR:-/tmp}/tsu-drill.XXXXXX")"
started=""
cleanup() {
  local code=$?
  trap - EXIT
  if [ -n "${started}" ] && [ -n "${keep}" ] && [ "${code}" -eq 0 ]; then
    rm -f "${work}/data.sql" "${work}/load.sql"
    echo
    echo "保留中（裡面是正式資料）。連線：PGPASSWORD=postgres ${PG_BIN}/psql -h 127.0.0.1 -p ${DB_PORT} -U postgres postgres"
    echo "查完一定要刪掉：supabase stop --project-id ${DRILL_ID} --no-backup && rm -rf '${work}'"
  else
    if [ -n "${started}" ]; then
      supabase stop --project-id "${DRILL_ID}" --no-backup >/dev/null 2>&1 ||
        echo "清除失敗，手動執行：supabase stop --project-id ${DRILL_ID} --no-backup" >&2
    fi
    rm -rf "${work}"
  fi
  exit "${code}"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

echo "備份檔：${dump}"

# 暫時專案：複製 supabase/，換掉 project_id 和 port，不灌開發用的 seed
mkdir -p "${work}/supabase"
cp -R "${REPO}/supabase/config.toml" "${REPO}/supabase/migrations" "${REPO}/supabase/functions" "${work}/supabase/"
sed -i '' \
  -e "s/^project_id = .*/project_id = \"${DRILL_ID}\"/" \
  -e 's/^\(port\) = 543\([0-9][0-9]\)$/\1 = 553\2/' \
  -e 's/^shadow_port = 54320$/shadow_port = 55320/' \
  -e 's/^inspector_port = 8083$/inspector_port = 8093/' \
  -e '/^\[db\.seed\]/,/^\[db\.network/ s/^enabled = true$/enabled = false/' \
  "${work}/supabase/config.toml"
grep -q "^project_id = \"${DRILL_ID}\"" "${work}/supabase/config.toml" || die "改不到暫時專案的 project_id。"
grep -q "^port = ${DB_PORT}$" "${work}/supabase/config.toml" || die "改不到暫時專案的 port。"

# 結構只建到備份當時的版本，之後的 migration 拿掉
versions="$("${PG_BIN}/pg_restore" --data-only -n supabase_migrations -t schema_migrations -f - "${dump}" |
  awk '/^COPY /{on=1; next} /^\\\.$/{on=0} on{print $1}')"
[ -n "${versions}" ] || die "備份裡讀不到 migration 版本。"
latest="$(echo "${versions}" | sort | tail -1)"
for file in "${work}/supabase/migrations/"*.sql; do
  version="$(basename "${file}")"
  version="${version%%_*}"
  if [ "${version}" -gt "${latest}" ]; then rm "${file}"; fi
done
for version in ${versions}; do
  ls "${work}/supabase/migrations/${version}_"*.sql >/dev/null 2>&1 ||
    die "repo 裡沒有 migration ${version}；先把分支更新到最新的 main。"
done
echo "備份當時的最新 migration：${latest}"

echo "啟動暫時的本機 Supabase（第一次要幾分鐘）…"
started=1
supabase start --workdir "${work}" \
  -x imgproxy,mailpit,studio,postgres-meta,edge-runtime,logflare,vector,realtime,postgrest,supavisor \
  >"${work}/start.log" 2>&1 || {
  tail -30 "${work}/start.log" >&2
  die "暫時專案啟動失敗。"
}

sql() { "${PG_BIN}/psql" -X -q -At -v ON_ERROR_STOP=1 "$@"; }

# 排程全部停掉：還原的資料裡有推播訂閱和背景工作，演練時不能真的送出去
sql -c "select cron.unschedule(jobid) from cron.job" >/dev/null

# 要灌的表：備份裡有資料的表。auth 和 storage 自己的 migration 紀錄已經在了，不重灌
"${PG_BIN}/pg_restore" --list "${dump}" |
  awk '
    / (TABLE DATA|SEQUENCE SET) (public|private|auth|storage) / &&
    !/ TABLE DATA auth schema_migrations / && !/ TABLE DATA storage migrations /
  ' >"${work}/list"
"${PG_BIN}/pg_restore" --data-only -L "${work}/list" -f "${work}/data.sql" "${dump}"
awk '{ for (i = 1; i <= NF; i++) if ($i == "DATA") { print $(i + 1) "." $(i + 2); next } }' \
  "${work}/list" >"${work}/tables"

# 比對用：備份檔裡每張表的列數
awk '
  on && /^\\\.$/ { print table, rows; on = 0; next }
  on { rows++; next }
  /^COPY / { table = $2; gsub(/"/, "", table); rows = 0; on = 1 }
' "${work}/data.sql" >"${work}/expected"

# 空的表不灌：雲端的 Auth、Storage 常比本機映像新，空表多一個欄位就會讓整次還原失敗
awk '
  on { print; if ($0 == "\\.") on = 0; next }
  /^COPY / {
    header = $0
    if ((getline) <= 0 || $0 == "\\.") next
    print header
    print
    on = 1
    next
  }
  { print }
' "${work}/data.sql" >"${work}/load.sql"

# migration 會先塞一些列（bucket、字典、設定），灌資料前清掉
nonempty=""
while read -r table; do
  [ "$(sql -c "select to_regclass('${table}') is not null")" = "t" ] || continue
  if [ "$(sql -c "select exists (select 1 from ${table})")" = "t" ]; then
    nonempty="${nonempty:+${nonempty}, }${table}"
  fi
done <"${work}/tables"

# 正式資料庫裡可能有改版前寫進去、不符合現在 CHECK 條件的舊資料（例如改過名單的產品事件）。
# CHECK 只在寫入時檢查，所以正式站沒事，但還原會卡住。灌資料前先拿掉自己資料表的 CHECK，
# 灌完原樣加回去（NOT VALID），再逐一驗證、列出哪些有舊資料。
cat >"${work}/checks-off.sql" <<'SQL'
-- 名稱一律帶 schema：備份的資料段會把 search_path 清空
select pg_catalog.set_config('search_path', '', false);
create temp table drill_checks on commit drop as
  select c.conrelid::regclass::text as rel, c.conname, replace(pg_get_constraintdef(c.oid), ' NOT VALID', '') as def
  from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
  where c.contype = 'c' and c.conislocal and n.nspname in ('public', 'private');
do $$
declare r record;
begin
  for r in select * from drill_checks loop
    execute format('alter table %s drop constraint %I', r.rel, r.conname);
  end loop;
end $$;
SQL
cat >"${work}/checks-on.sql" <<'SQL'
do $$
declare r record;
begin
  for r in select * from drill_checks loop
    execute format('alter table %s add constraint %I %s not valid', r.rel, r.conname, r.def);
  end loop;
end $$;
SQL
cat >"${work}/checks-validate.sql" <<'SQL'
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass::text as rel, c.conname
    from pg_constraint c join pg_class t on t.oid = c.conrelid join pg_namespace n on n.oid = t.relnamespace
    where c.contype = 'c' and not c.convalidated and n.nspname in ('public', 'private')
  loop
    begin
      execute format('alter table %s validate constraint %I', r.rel, r.conname);
    exception when check_violation then
      raise warning '有舊資料不符合現在的檢查（照原樣還原）：% %', r.rel, r.conname;
    end;
  end loop;
end $$;
SQL

echo "灌資料…"
# VERBOSITY=terse：出錯時不印出整列內容
{
  # 關掉觸發器和外鍵檢查，資料照備份原樣寫入
  echo "set client_min_messages = warning;"
  echo "set session_replication_role = replica;"
  cat "${work}/checks-off.sql"
  if [ -n "${nonempty}" ]; then echo "truncate table ${nonempty} cascade;"; fi
  cat "${work}/load.sql"
  cat "${work}/checks-on.sql"
} | sql -v VERBOSITY=terse --single-transaction >/dev/null
sql -v VERBOSITY=terse -f "${work}/checks-validate.sql"

compared=0
total=0
mismatch=0
echo
echo "資料表 備份 還原後"
while read -r table expected; do
  if [ "$(sql -c "select to_regclass('${table}') is not null")" != "t" ]; then
    # 本機沒有的新表：空的沒差，有資料就算沒還原到
    [ "${expected}" = "0" ] && continue
    actual=0
  else
    actual="$(sql -c "select count(*) from ${table}")"
  fi
  compared=$((compared + 1))
  total=$((total + actual))
  case "${table}" in
    auth.users | auth.identities | public.user_profiles | public.cooks | public.photos | storage.objects)
      echo "${table} ${expected} ${actual}"
      ;;
  esac
  if [ "${expected}" != "${actual}" ]; then
    mismatch=$((mismatch + 1))
    echo "不一致：${table} 備份 ${expected}，還原後 ${actual}"
  fi
done <"${work}/expected"

echo
echo "比對了 ${compared} 張表、共 ${total} 列，不一致 ${mismatch} 張。"
[ "${compared}" -gt 0 ] && [ "${mismatch}" -eq 0 ] || die "還原演練沒有通過。"
echo "還原演練通過。"
