-- 2-43 我們之間的卡片：shared_dishes 的卡片欄位、分組參數、每組上限與游標
-- a 是看的人，b 是好友，c 和 b 是好友但和 a 沒關係
begin;
select plan(26);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'a'::uuid, :'b'::uuid), (:'b'::uuid, :'c'::uuid)) v(x, y);

create temp table dd as select row_number() over (order by id) as n, id, name from (select id, name from public.dishes order by id limit 20) x;
grant select on dd to authenticated;
create function pg_temp.dish(p_n int) returns text language sql as $$ select id from dd where n = p_n $$;
create function pg_temp.name(p_n int) returns text language sql as $$ select name from dd where n = p_n $$;
-- 有給一道菜時，菜名就用字典的名稱（同一道菜看菜名，不看版本的 dish_id）

create function pg_temp.cook(
  p_user uuid, p_dish text, p_at timestamptz, p_body text default null, p_visibility text default 'friends'
) returns uuid language plpgsql as $$
declare
  v_version uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
  values (v_version, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at, body)
  values (v_cook, p_user, v_version, (select d.name from public.dishes d where d.id = p_dish), '2026-11-01', 'published', p_visibility, p_at, p_body);
  return v_cook;
end;
$$;

-- 想做收進來的時間由資料庫設定；測試要指定時間，這個交易裡先關掉
alter table public.wishes disable trigger set_timestamps;

create function pg_temp.wish(
  p_user uuid, p_dish text, p_shared boolean, p_at timestamptz,
  p_note text default null, p_share_text text default null, p_ancestor uuid default null,
  p_done boolean default false, p_source uuid default null
) returns uuid language plpgsql as $$
declare
  v_wish uuid := private.uuid_v7();
begin
  insert into public.wishes (id, user_id, title, dish_id, shared_to_feed, note, share_text, ancestor_id, done_at, source_cook_id, created_at)
  values (v_wish, p_user, (select d.name from public.dishes d where d.id = p_dish), p_dish, p_shared, p_note, p_share_text, p_ancestor, case when p_done then p_at end, p_source, p_at);
  return v_wish;
end;
$$;

select private.uuid_v7() as ux \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, title, site_name, thumbnail_url) values
  (:'ux', 'web:t.example/x', 'https://t.example/x', 'article', 't.example', 'ok', 'X 的食譜', '某某廚房', 'https://t.example/x.jpg');

-- 都做過 5 道（1～5）：第 3、4 道最新時間一樣，游標要靠鍵值接上
select pg_temp.cook(:'b', pg_temp.dish(n), at), pg_temp.cook(:'a', pg_temp.dish(n), at)
from (values (1, '2026-11-05'::timestamptz), (2, '2026-11-04'), (3, '2026-11-03 12:00:00.123456'),
             (4, '2026-11-03 12:00:00.123456'), (5, '2026-11-02')) v(n, at);
-- 他想做、我做過 4 道（6～9）：他的想做都寫了只有自己看得到的備註
select pg_temp.wish(:'b', pg_temp.dish(n), true, '2026-10-01'::timestamptz + n * interval '1 day', '他的秘密備註', '想試試' || n),
       pg_temp.cook(:'a', pg_temp.dish(n), '2026-09-01', null)
from generate_series(6, 9) n;

-- 欄位：第 10 道，他做過（有做法和心得）、我想做（有備註、從 c 的紀錄收進來）
select pg_temp.cook(:'b', pg_temp.dish(10), '2026-12-01 08:00',
         E'- 先爆香蔥薑\n- 加米酒\r\n12. 收汁\n\n1.5 杯水　' || repeat('好', 150)) as b10 \gset
select pg_temp.cook(:'c', pg_temp.dish(15), '2026-08-01') as c15 \gset
select pg_temp.wish(:'a', pg_temp.dish(10), false, '2026-11-15 09:00', '我的備註', null, null, false, :'c15') as a10 \gset
-- 第 11 道：他標成做過了（他寫的備註不能出現）、我想做
select pg_temp.wish(:'b', pg_temp.dish(11), true, '2026-10-20', '他的秘密備註', '做過了喔', null, true) as b11 \gset
select pg_temp.wish(:'a', pg_temp.dish(11), false, '2026-10-21') as a11 \gset
-- 第 12 道：兩邊收同一個網址的想做；他的是從我看得到的紀錄收進來
select pg_temp.wish(:'b', pg_temp.dish(12), true, '2026-10-10', '他的秘密備註', null, :'ux', false, :'b10') as b12 \gset
select pg_temp.wish(:'a', pg_temp.dish(12), false, '2026-10-11', null, null, :'ux') as a12 \gset

select tests.login_as(:'a');
create temp table r as select * from public.shared_dishes(:'b');

---------------------------------------------------------------------------
-- 卡片要用的欄位
---------------------------------------------------------------------------
select is((select count(*)::int from r where r::text like '%秘密%'), 0, '絕不回他的備註');
select is(
  (select their_excerpt from r where dish_name = pg_temp.name(10)),
  left('先爆香蔥薑 加米酒 收汁 1.5 杯水 ' || repeat('好', 150), 120),
  '做法和心得的開頭：拿掉列點與編號、併成一行、最多 120 字'
);
select results_eq(
  format('select my_excerpt, my_note, their_marked_only, my_marked_only from r where dish_name = %L', pg_temp.name(10)),
  $$values (null::text, '我的備註', false, false)$$,
  '我的想做給我的備註；沒寫內文是空的'
);
select results_eq(
  format('select their_at, my_at, latest_at from r where dish_name = %L', pg_temp.name(10)),
  $$values ('2026-12-01 08:00'::timestamptz, '2026-11-15 09:00'::timestamptz, '2026-12-01 08:00'::timestamptz)$$,
  '紀錄給發佈時間、想做給收進來的時間'
);
select is((select my_source_cook_id from r where dish_name = pg_temp.name(10)), null, '來源紀錄我看不到：不給');
select results_eq(
  format('select their_marked_only, their_cook_id, their_wish_id, their_share_text, my_marked_only from r where dish_name = %L', pg_temp.name(11)),
  format('values (true, null::uuid, %L::uuid, %L, false)', :'b11', '做過了喔'),
  '只標成做過了'
);
select results_eq(
  format($$select their_ancestor ->> 'url', their_ancestor ->> 'title', their_ancestor ->> 'site_name', their_ancestor ->> 'kind',
           their_ancestor ->> 'thumbnail_url', their_ancestor ->> 'embeddable', their_ancestor ->> 'key', their_ancestor ->> 'domain'
         from r where dish_name = %L$$, pg_temp.name(12)),
  $$values ('https://t.example/x', 'X 的食譜', '某某廚房', 'article', 'https://t.example/x.jpg', 'false', 'web:t.example/x', 't.example')$$,
  '祖先的資料'
);
select is(
  (select their_ancestor ->> 'id' from r where dish_name = pg_temp.name(12)),
  (select my_ancestor ->> 'id' from r where dish_name = pg_temp.name(12)),
  '兩邊同一個網址：同一個祖先'
);
select is((select their_source_cook_id from r where dish_name = pg_temp.name(12)), :'b10'::uuid, '看得到的來源紀錄');
select results_eq(
  format('select their_share_text, my_excerpt, my_at from r where dish_name = %L', pg_temp.name(6)),
  $$values ('想試試6', null::text, '2026-09-01'::timestamptz)$$,
  '他的想做給動態的話'
);

---------------------------------------------------------------------------
-- 不帶參數：四組全部，順序和原本一樣
---------------------------------------------------------------------------
select results_eq(
  'select kind, count(*)::int from r group by kind order by kind',
  $$values ('both_cooked', 5), ('both_want', 1), ('i_cooked_they_want', 4), ('they_cooked_i_want', 2)$$,
  '不帶參數：每組全部'
);
select results_eq(
  format('select dish_key from public.shared_dishes(%L, null, null, null)', :'b'),
  'select dish_key from r',
  '新參數給 null 和不給一樣'
);
select results_eq(
  format('select dish_key from public.shared_dishes(%L)', :'b'),
  $$select dish_key from r
    order by array_position(array['both_cooked', 'i_cooked_they_want', 'they_cooked_i_want', 'both_want'], kind), latest_at desc, dish_key$$,
  '照組、最新、鍵值排'
);

---------------------------------------------------------------------------
-- p_limit 每組各算
---------------------------------------------------------------------------
select results_eq(
  format('select kind, count(*)::int from public.shared_dishes(%L, p_limit => 4) group by kind order by kind', :'b'),
  $$values ('both_cooked', 4), ('both_want', 1), ('i_cooked_they_want', 4), ('they_cooked_i_want', 2)$$,
  'p_limit 每組各算'
);
select results_eq(
  format($$select dish_name from public.shared_dishes(%L, p_limit => 2) where kind = 'i_cooked_they_want'$$, :'b'),
  format('values (%L), (%L)', pg_temp.name(9), pg_temp.name(8)),
  '每組給最新的幾道'
);

---------------------------------------------------------------------------
-- p_kind 與游標
---------------------------------------------------------------------------
select results_eq(
  format($$select dish_key from public.shared_dishes(%L, 'both_cooked')$$, :'b'),
  $$select dish_key from r where kind = 'both_cooked'$$,
  'p_kind 只回那一組'
);
select is((select count(*)::int from public.shared_dishes(:'b', 'nope')), 0, '不認得的組：零列');

create temp table p1 as select * from public.shared_dishes(:'b', 'both_cooked', 3);
create temp table p2 as
  select * from public.shared_dishes(:'b', 'both_cooked', 3,
    (select jsonb_build_object('at', latest_at, 'key', dish_key) from p1 order by latest_at, dish_key desc limit 1));
select is((select count(*)::int from p1), 3, '第一頁 3 道');
select results_eq(
  'select dish_key from p1 union all select dish_key from p2',
  $$select dish_key from r where kind = 'both_cooked'$$,
  '游標接得上、不重複（最新時間一樣的靠鍵值分開）'
);
select is(
  (select count(*)::int from public.shared_dishes(:'b', 'both_cooked', 3,
    (select jsonb_build_object('at', latest_at, 'key', dish_key) from p2 order by latest_at, dish_key desc limit 1))),
  0, '最後一頁之後是空的'
);

---------------------------------------------------------------------------
-- 打不開的人帶了參數也是零列；權限
---------------------------------------------------------------------------
select is((select count(*)::int from public.shared_dishes(:'c', 'both_cooked', 4)), 0, '不是好友');
select tests.logout();
select is(to_regprocedure('public.shared_dishes(uuid)'), null, '舊的簽名已經換掉，呼叫不會分不清');
select is(has_function_privilege('authenticated', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), true, '登入的人可以呼叫');
select is(has_function_privilege('anon', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), false, '沒登入不能呼叫');
select is(has_function_privilege('service_role', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), false, '服務權限不能呼叫');
select is(has_function_privilege('authenticated', 'private.body_excerpt(text)', 'execute'), false, '摘要用的函式不開放');

select * from finish();
rollback;
