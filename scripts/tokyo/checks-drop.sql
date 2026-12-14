-- 灌資料前先拿掉 public 的 CHECK：有些規則呼叫函式，函式改嚴之後舊資料不符合（舊庫不會回頭檢查，重灌才擋下）。
-- 定義先記在暫存表，灌完由 checks-restore.sql 加回。要和灌資料在同一個交易。
set search_path = '';
create temporary table tokyo_checks on commit drop as
  select c.conrelid::regclass::text as tbl, c.conname, pg_get_constraintdef(c.oid) as def, c.convalidated
  from pg_constraint c join pg_class t on t.oid = c.conrelid
  where c.contype = 'c' and t.relnamespace = 'public'::regnamespace;
do $$
declare r record;
begin
  for r in select * from tokyo_checks loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;
