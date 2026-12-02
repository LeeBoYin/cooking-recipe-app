-- 想做：只有本人；App 只能改自己想做的話（note）；軟刪除（16 第四節）
begin;
select plan(18);

create function tests.row_count(p_sql text)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on function tests.row_count(text) to authenticated;

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select id as dish from public.dishes where origin = 'dictionary' and not deprecated order by id limit 1 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w_del \gset
select private.uuid_v7() as w_bob \gset

insert into public.wishes (id, user_id, title, note, dish_id) values
  (:'w1', :'alice', '麻婆豆腐', '想試試看花椒', :'dish'),
  (:'w2', :'alice', '蛋炒飯', null, null),
  (:'w_bob', :'bob', '鮑伯的想做', null, null);
insert into public.wishes (id, user_id, title, deleted_at) values (:'w_del', :'alice', '刪掉的想做', now());

---------------------------------------------------------------------------
-- 只有本人
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.wishes), 3, '看得到自己的想做（含最近刪除）');
select is((select count(*)::int from public.wishes where id = :'w_bob'), 0, '看不到別人的想做');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from public.wishes), 1, '另一個人只看得到自己的');
select tests.logout();

set local role anon;
select throws_ok($$select * from public.wishes$$, '42501', null, '匿名不能讀');
reset role;

---------------------------------------------------------------------------
-- 本人只能直接改 note
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select lives_ok(format($$update public.wishes set note = '加一點糖' where id = '%s'$$, :'w2'), '可以改自己想做的話');
select is((select note from public.wishes where id = :'w2'), '加一點糖', '寫進去了');
select throws_ok(format($$update public.wishes set title = '改菜名' where id = '%s'$$, :'w1'), '42501', null, '菜名不能直接改');
select throws_ok(format($$update public.wishes set deleted_at = now() where id = '%s'$$, :'w1'), '42501', null, '軟刪除只經資料庫函式');
select throws_ok(format($$update public.wishes set user_id = '%s' where id = '%s'$$, :'bob', :'w1'), '42501', null, '不能換擁有者');
select throws_ok(format($$insert into public.wishes (id, user_id, title) values ('%s', '%s', 'x')$$, private.uuid_v7(), :'alice'), '42501', null, '不能直接新增（經 add_wish）');
select throws_ok($$delete from public.wishes$$, '42501', null, '不能直接刪除');
select throws_ok(format($$update public.wishes set note = %L where id = '%s'$$, repeat('字', 501), :'w1'), '22001', null, '想做的話超過 500 字');
select is(tests.row_count(format($$update public.wishes set note = 'hack' where id = '%s'$$, :'w_bob')), 0, '改不到別人的想做');
select is(tests.row_count(format($$update public.wishes set note = 'hack' where id = '%s'$$, :'w_del')), 0, '最近刪除的想做不能改（要先復原）');
select tests.logout();

---------------------------------------------------------------------------
-- 停用的帳號不能改
---------------------------------------------------------------------------
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok(format($$update public.wishes set note = '停用了' where id = '%s'$$, :'w1'), '42501', null, '停用的帳號不能改');
select tests.logout();

---------------------------------------------------------------------------
-- 檢查約束
---------------------------------------------------------------------------
select throws_ok(format($$insert into public.wishes (id, user_id, title) values ('%s', '%s', '  ')$$, private.uuid_v7(), :'alice'), '23514', null, '菜名不能空');
select throws_ok(format($$insert into public.wishes (id, user_id, title) values ('%s', '%s', %L)$$, private.uuid_v7(), :'alice', repeat('菜', 41)), '22001', null, '菜名超過 40 字');
select throws_ok(format($$insert into public.wishes (id, user_id, title, dish_id) values ('%s', '%s', 'x', 'no-such-dish')$$, private.uuid_v7(), :'alice'), '23503', null, '一道菜要在字典裡');

select * from finish();
rollback;
