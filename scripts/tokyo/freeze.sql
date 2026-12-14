-- 凍結舊專案的寫入：public、private 每張表加「寫入就報錯」的觸發器（讀取照常；RPC、Edge Functions 一樣擋得住）
create schema if not exists migration_freeze;
create or replace function migration_freeze.block() returns trigger language plpgsql as $$
begin
  raise exception '系統搬家中，暫時不能新增或修改' using errcode = '25006';
end $$;
grant usage on schema migration_freeze to public;
grant execute on function migration_freeze.block() to public;
do $$
declare r record;
begin
  for r in select schemaname, tablename from pg_tables where schemaname in ('public', 'private') loop
    execute format('create or replace trigger zz_migration_freeze before insert or update or delete or truncate on %I.%I for each statement execute function migration_freeze.block()', r.schemaname, r.tablename);
  end loop;
end $$;
