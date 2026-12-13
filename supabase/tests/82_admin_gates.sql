-- 2-52 後台的門檻面板：次數算得對、只回次數、只有服務權限呼叫得到
begin;
select plan(18);

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';
insert into public.dishes (id, origin, name, match_terms) values
  ('zz-gate-a', 'dictionary', '門檻測試菜', array['門檻測試菜']), ('zz-gate-b', 'dictionary', '門檻測試菜二', array['門檻測試菜二']);

-- 建一筆紀錄（自己的版本），回傳紀錄 ID
create function pg_temp.mk_cook(p_user uuid, p_days_ago integer, p_dish text default null, p_status text default 'published')
returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7(); c uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by) values (v, p_user, p_dish, case when p_dish is not null then 'dictionary' end);
  insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at)
    values (c, p_user, v, '私人菜名', '私人內文', current_date, p_status,
            case when p_status = 'published' then now() - make_interval(days => p_days_ago) end);
  return c;
end $$;

create function pg_temp.gates(p_admin uuid) returns jsonb language sql as $$ select public.admin_get_gates(p_admin) $$;

select is((pg_temp.gates(:'admin') ->> 'total_cooks')::int, 0, '沒有紀錄時是 0');
select is(jsonb_array_length(pg_temp.gates(:'admin') -> 'weekly_cooks'), 4, '固定回四週');

-- 原作 r（a）→ b 接著做 r1 → c 接著做 r2；另一道原作 s（a）→ b 接著做
select pg_temp.mk_cook(:'a', 40, 'zz-gate-a') as r \gset
select pg_temp.mk_cook(:'b', 20, 'zz-gate-a') as r1 \gset
select pg_temp.mk_cook(:'c', 10, 'zz-gate-a') as r2 \gset
select pg_temp.mk_cook(:'a', 9, 'zz-gate-b') as s \gset
select pg_temp.mk_cook(:'b', 2, 'zz-gate-b') as s1 \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values
  (:'r1', 'continue', :'r'), (:'r2', 'continue', :'r1'), (:'s1', 'continue', :'s');
-- 草稿與刪掉的不算
select pg_temp.mk_cook(:'c', 0, 'zz-gate-b', 'draft') as d \gset
select pg_temp.mk_cook(:'c', 1, 'zz-gate-b') as gone \gset
update public.cooks set deleted_at = now() where id = :'gone';

select is((pg_temp.gates(:'admin') ->> 'total_cooks')::int, 5, '累計只算已發佈、沒刪除的');
select is((pg_temp.gates(:'admin') ->> 'active_users')::int, 3, '最近 28 天發過紀錄的人（含 b、c、a）');
select is(
  (select jsonb_agg((w ->> 'cooks')::int) from jsonb_array_elements(pg_temp.gates(:'admin') -> 'weekly_cooks') w),
  '[0, 1, 2, 1]'::jsonb, '四週由舊到新：20 天前、10 與 9 天前、2 天前');
select is((pg_temp.gates(:'admin') ->> 'dishes_by_2')::int, 2, '兩道菜都有 2 人以上');
select is((pg_temp.gates(:'admin') ->> 'dishes_by_3')::int, 1, '只有一道有 3 人（刪掉的 c 不算）');
select is((pg_temp.gates(:'admin') ->> 'continue_cooks')::int, 3, '累計接著做');
select is((pg_temp.gates(:'admin') ->> 'second_gen_chains')::int, 2, '一條以原作算：兩道原作');

-- 同一道原作再被另一個人接著做，條數不變
select pg_temp.mk_cook(:'c', 1) as s2 \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'s2', 'continue', :'s');
select is((pg_temp.gates(:'admin') ->> 'second_gen_chains')::int, 2, '同一道原作多人接著做只算一條');

-- 中間那筆變墓碑，血緣還在；接著做的紀錄被刪掉就不算這一條
update public.cooks set purged_at = now(), title = '', body = null where id = :'r1';
select is((pg_temp.gates(:'admin') ->> 'second_gen_chains')::int, 2, '中間節點變墓碑，原作仍算一條');
update public.cooks set deleted_at = now() where id in (:'s1', :'s2');
select is((pg_temp.gates(:'admin') ->> 'second_gen_chains')::int, 1, '接著做的都刪掉，那一條不算');

select ok(pg_temp.gates(:'admin')::text !~ '私人', '不回菜名與內文');
select ok(position(:'a' in pg_temp.gates(:'admin')::text) = 0, '不回使用者 ID');

set local role service_role;
select lives_ok(format($$select public.admin_get_gates(%L)$$, :'admin'), '服務權限呼叫得到');
select throws_ok(format($$select public.admin_get_gates(%L)$$, :'a'), '42501', null, '參數不是管理員也不行');
reset role;

select tests.login_as(:'a');
select throws_ok(format($$select public.admin_get_gates(%L)$$, :'admin'), '42501', null, '一般使用者呼叫不到');
select tests.logout();
set local role anon;
select throws_ok($$select public.admin_get_gates(null)$$, '42501', null, '匿名呼叫不到');
reset role;

select * from finish();
rollback;
