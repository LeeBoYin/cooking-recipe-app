-- 加回 CHECK。原本驗證過的就再驗證一次；舊資料不符合的維持 NOT VALID（只檢查之後新增、修改的列，和舊庫一樣）。
set search_path = '';
do $$
declare r record;
begin
  for r in select * from tokyo_checks order by tbl, conname loop
    execute format('alter table %s add constraint %I %s', r.tbl, r.conname, regexp_replace(r.def, ' NOT VALID$', '') || ' NOT VALID');
    if r.convalidated then
      begin
        execute format('alter table %s validate constraint %I', r.tbl, r.conname);
      exception when check_violation then
        raise warning '% 的 % 有舊資料不符合，保留原資料、只檢查之後的寫入', r.tbl, r.conname;
      end;
    end if;
  end loop;
end $$;
