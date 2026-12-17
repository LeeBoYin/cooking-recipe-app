-- 2-61 紀錄知道你有沒有做過同一道菜：feed_page 的 cook.my_cooked、cook_my_cooked、cook_my_cooked_list
-- alice 是看的人；bob、carol 是她的好友（bob 發紀錄）
begin;
select plan(26);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values (:'alice'::uuid, :'bob'::uuid), (:'alice'::uuid, :'carol'::uuid), (:'bob'::uuid, :'carol'::uuid)) f(a, b);

create temp table dd as select row_number() over (order by id) as n, id from (select id from public.dishes order by id limit 6) x;
select id as d1 from dd where n = 1 \gset
select id as d2 from dd where n = 2 \gset
select id as d3 from dd where n = 3 \gset
select id as d4 from dd where n = 4 \gset
select id as d5 from dd where n = 5 \gset
select id as d6 from dd where n = 6 \gset

select private.uuid_v7() as ua \gset
select private.uuid_v7() as ub \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok', null),
  (:'ub', 'web:t.example/b', 'https://t.example/b', 'article', 't.example', 'ok', null);

-- 有給一道菜時，菜名就用字典的名稱（同一道菜看菜名，不看版本的 dish_id）
create function pg_temp.cook(
  p_user uuid, p_dish text, p_title text, p_visibility text default 'friends',
  p_on date default current_date, p_status text default 'published'
) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
    values (v_ver, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), p_on, p_visibility, p_status, case when p_status = 'published' then now() end);
  return v_cook;
end;
$$;
-- 以 p_viewer 的身分讀動態裡某一筆的 my_cooked
create function pg_temp.mine(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.cook -> 'my_cooked' into v from public.feed_page(null, null, 50) f where f.post_id = p_cook;
  perform tests.logout();
  return v;
end;
$$;
-- 以 p_viewer 的身分呼叫 cook_my_cooked
create function pg_temp.rpc(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) into v from public.cook_my_cooked(p_cook) r;
  perform tests.logout();
  return v;
end;
$$;
-- 以 p_viewer 的身分呼叫 cook_my_cooked_list
create function pg_temp.list(p_viewer uuid, p_cook uuid, p_on date default null, p_id uuid default null, p_limit integer default 20)
returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_agg(to_jsonb(r) order by r.on_date desc, r.entry_id desc), '[]'::jsonb) into v
  from public.cook_my_cooked_list(p_cook, p_on, p_id, p_limit) r;
  perform tests.logout();
  return v;
end;
$$;

-- bob 的紀錄：一道菜 d1、一個網址 ua、沒有對到的 d3、只有自己的 d2、d4、d5
select pg_temp.cook(:'bob', :'d1', '蒜頭雞湯') as c_dish \gset
select pg_temp.cook(:'bob', null, '網址的菜') as c_url \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_url', 'ancestor', :'ua');
select pg_temp.cook(:'bob', :'d3', '別的菜') as c_other \gset
select pg_temp.cook(:'bob', :'d2', '只有自己', 'private') as c_private \gset
select pg_temp.cook(:'bob', :'d4', '標成做過的菜') as c_marked \gset
select pg_temp.cook(:'bob', :'d5', '接著做的菜') as c_cont \gset
select pg_temp.cook(:'alice', :'d6', '我自己的', 'friends', current_date) as c_mine \gset

-- 同一道菜：alice 做過一次（10 天前）
select pg_temp.cook(:'alice', :'d1', '我的蒜頭雞湯', 'private', current_date - 10) as a_d1 \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'relation', 'same_dish', '同一道菜是 same_dish');
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'last_id', :'a_d1', '最近的一筆是那一筆（只有自己看得到的也算）');
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'last_kind', 'cook', '是一筆紀錄');
select is((pg_temp.mine(:'alice', :'c_dish') ->> 'multiple')::boolean, false, '只有一筆不是 multiple');
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '不同的菜沒有');
select is(pg_temp.mine(:'alice', :'c_mine'), 'null'::jsonb, '自己的紀錄沒有');

-- 做第二次：最近的是新的那筆，multiple 變 true
select pg_temp.cook(:'alice', :'d1', '我的蒜頭雞湯 2', 'friends', current_date - 3) as a_d1b \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'last_id', :'a_d1b', '最近的是新的那筆');
select is((pg_temp.mine(:'alice', :'c_dish') ->> 'multiple')::boolean, true, '兩筆以上是 multiple');

-- 草稿、刪除的不算
select pg_temp.cook(:'alice', :'d3', '草稿', 'private', current_date, 'draft') as a_draft \gset
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '草稿不算');
select pg_temp.cook(:'alice', :'d3', '刪掉的') as a_del \gset
update public.cooks set deleted_at = now() where id = :'a_del';
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '刪除的不算');

-- 同一個網址
select pg_temp.cook(:'alice', null, '我的網址菜', 'friends', current_date - 20) as a_url \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'a_url', 'ancestor', :'ua');
select is(pg_temp.mine(:'alice', :'c_url') ->> 'last_id', :'a_url', '同一個網址對得到');
select pg_temp.cook(:'alice', null, '別的網址', 'friends', current_date) as a_ub \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'a_ub', 'ancestor', :'ub');
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '網址不同沒有');

-- 我接著這筆做：from_this（就算一道菜對不上）
select pg_temp.cook(:'alice', null, '接著做的', 'friends', current_date - 1) as a_cont \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'a_cont', 'continue', :'c_other');
select is(pg_temp.mine(:'alice', :'c_other') ->> 'relation', 'from_this', '我接著這筆做是 from_this');
select is(pg_temp.mine(:'alice', :'c_other') ->> 'last_id', :'a_cont', '最近的是接著做的那一筆');

-- 這筆接著我的做：from_mine，優先於 same_dish
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'c_cont', 'continue', :'a_d1');
select is(pg_temp.mine(:'alice', :'c_cont') ->> 'relation', 'from_mine', '這筆接著我的做是 from_mine');

-- 只標成做過了的想做（沒有紀錄）
select private.uuid_v7() as w1 \gset
insert into public.wishes (id, user_id, title, dish_id, done_at) values (:'w1', :'alice', (select name from public.dishes where id = :'d4'), :'d4', now() - interval '2 days');
select is(pg_temp.mine(:'alice', :'c_marked') ->> 'last_kind', 'wish', '只標成做過了的想做算，種類是 wish');
select is(pg_temp.mine(:'alice', :'c_marked') ->> 'last_id', :'w1', '最近的是那則想做');
select private.uuid_v7() as w2 \gset
insert into public.wishes (id, user_id, title, dish_id) values (:'w2', :'alice', (select name from public.dishes where id = :'d3'), :'d3');
select pg_temp.cook(:'bob', :'d3', '同一道但只想做') as c_pend \gset
select is(pg_temp.mine(:'alice', :'c_pend'), 'null'::jsonb, '還沒做過的想做不算');

-- 別人做過的不會對給 alice
select pg_temp.cook(:'carol', :'d2', 'carol 的') as cc \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'last_id', :'a_d1b', 'carol 的紀錄不影響 alice');

-- cook_my_cooked：一筆紀錄頁
select is(pg_temp.rpc(:'alice', :'c_dish') -> 0 ->> 'relation', 'same_dish', 'cook_my_cooked 對得到');
select is(pg_temp.rpc(:'alice', :'c_mine'), '[]'::jsonb, 'cook_my_cooked：自己的紀錄回零列');
select is(pg_temp.rpc(:'alice', :'c_private'), '[]'::jsonb, 'cook_my_cooked：看不到的紀錄回零列');
select is(pg_temp.rpc(:'dave', :'c_dish'), '[]'::jsonb, 'cook_my_cooked：不是好友（看不到）回零列');

-- cook_my_cooked_list：新的在前、分頁
select is(
  (select jsonb_agg(x ->> 'entry_id' order by ord) from jsonb_array_elements(pg_temp.list(:'alice', :'c_dish')) with ordinality t(x, ord)),
  jsonb_build_array(:'a_d1b', :'a_d1'),
  'list：新的在前');
select is(
  pg_temp.list(:'alice', :'c_dish', null, null, 1) -> 0 ->> 'has_more', 'true', 'list：有下一頁');
select is(
  pg_temp.list(:'alice', :'c_dish', (current_date - 3), :'a_d1b'::uuid, 1) -> 0 ->> 'entry_id', :'a_d1', 'list：下一頁接著游標');

select * from finish();
rollback;
