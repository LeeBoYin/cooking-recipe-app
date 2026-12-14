#!/bin/bash
# 第 3 步：比對新舊專案的結構與權限。只讀。
source "$(dirname "$0")/lib.sh"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/tokyo.XXXXXX")"
trap 'rm -rf "${tmp}"' EXIT

# 註解、設定列、凍結用的觸發器不算差異。授權的先後順序不影響權限，另外排序後比
schema() {
  (use_$1; "${PG_BIN}/pg_dump" --schema-only -n public -n private) |
    grep -vE '^(--|SET |SELECT pg_catalog|\\(un)?restrict|$)|zz_migration_freeze' >"${tmp}/$1.all"
  grep -vE '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) ' "${tmp}/$1.all"
  grep -E '^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) ' "${tmp}/$1.all" | LC_ALL=C sort
}
# pg_dump 看不到的部分
extras() {
  "$1_sql" -tA <<'SQL'
select 'ext ' || extname from pg_extension order by 1;
select 'bucket ' || concat_ws(' ', id, public, file_size_limit, allowed_mime_types::text) from storage.buckets order by 1;
select 'policy ' || concat_ws(' ', schemaname, tablename, policyname, cmd, roles::text, qual, with_check) from pg_policies where schemaname = 'storage' order by 1;
select 'trigger ' || pg_get_triggerdef(t.oid) from pg_trigger t where not t.tgisinternal and t.tgrelid in ('auth.users'::regclass) order by 1;
select 'cron ' || concat_ws(' ', jobname, schedule, command) from cron.job order by 1;
select 'realtime ' || schemaname || '.' || tablename from pg_publication_tables where pubname = 'supabase_realtime' order by 1;
select 'role ' || rolname || ' login=' || rolcanlogin || ' ' || coalesce(rolconfig::text, '') from pg_roles where rolname !~ '^(pg_|supabase_)' order by 1;
select 'schema ' || nspname || ' ' || coalesce(array(select a::text from unnest(nspacl) a order by 1)::text, '') from pg_namespace where nspname in ('public', 'private') order by 1;
SQL
}

step "資料表、函式、權限（< 舊、> 東京）"
schema old >"${tmp}/old.sql"
schema new >"${tmp}/new.sql"
if diff "${tmp}/old.sql" "${tmp}/new.sql" >"${tmp}/diff"; then ok "沒有差異"; else cat "${tmp}/diff"; warn "上面的差異要看過（灌過資料後，舊資料不符合的 CHECK 會顯示成 NOT VALID，是預期的）"; fi

step "bucket、政策、排程、角色"
extras old >"${tmp}/old.txt"
extras new >"${tmp}/new.txt"
if diff "${tmp}/old.txt" "${tmp}/new.txt" >"${tmp}/diff2"; then ok "沒有差異"; else cat "${tmp}/diff2"; warn "上面的差異要看過（backup_ro 不重建是預期的）"; fi
echo
echo "把結果給 Claude 看過，再做下一步。"
