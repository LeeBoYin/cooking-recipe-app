-- 2-58 紀錄知道你有沒有想做同一道菜：feed_page 的 cook.my_wish 與 cook_my_wish
-- alice 是看的人；bob、carol 是她的好友（bob 發紀錄，carol 也有自己的想做）
begin;
select plan(22);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values (:'alice'::uuid, :'bob'::uuid), (:'alice'::uuid, :'carol'::uuid), (:'bob'::uuid, :'carol'::uuid)) f(a, b);

create temp table dd as select row_number() over (order by id) as n, id from (select id from public.dishes order by id limit 4) x;
select id as d1 from dd where n = 1 \gset
select id as d2 from dd where n = 2 \gset
select id as d3 from dd where n = 3 \gset

select private.uuid_v7() as ua \gset
select private.uuid_v7() as ub \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ua', 'web:t.example/a', 'https://t.example/a', 'article', 't.example', 'ok', null),
  (:'ub', 'web:t.example/b', 'https://t.example/b', 'article', 't.example', 'ok', null);

-- 有給一道菜時，菜名就用字典的名稱（同一道菜看菜名，不看版本的 dish_id）
create function pg_temp.cook(p_user uuid, p_dish text, p_title text, p_visibility text default 'friends') returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
    values (v_ver, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), current_date, p_visibility, 'published', now());
  return v_cook;
end;
$$;
create function pg_temp.wish(
  p_user uuid, p_title text, p_dish text default null, p_ancestor uuid default null, p_source uuid default null,
  p_at timestamptz default now()
) returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7();
begin
  insert into public.wishes (id, user_id, title, dish_id, ancestor_id, source_cook_id, created_at)
    values (v, p_user, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), p_dish, p_ancestor, p_source, p_at);
  return v;
end;
$$;
-- 以 p_viewer 的身分讀動態裡某一筆的 my_wish
create function pg_temp.mine(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.cook -> 'my_wish' into v from public.feed_page(null, null, 50) f where f.post_id = p_cook;
  perform tests.logout();
  return v;
end;
$$;
-- 以 p_viewer 的身分呼叫 cook_my_wish，回傳 wish_id 與 relation 的 jsonb 陣列
create function pg_temp.rpc(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_agg(jsonb_build_object('wish_id', r.wish_id, 'relation', r.relation)), '[]'::jsonb)
    into v from public.cook_my_wish(p_cook) r;
  perform tests.logout();
  return v;
end;
$$;

-- bob 的紀錄：一道菜 d1、一個網址 ua、一個都沒有的
select pg_temp.cook(:'bob', :'d1', '蒜頭雞湯') as c_dish \gset
select pg_temp.cook(:'bob', null, '網址的菜') as c_url \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_url', 'ancestor', :'ua');
select pg_temp.cook(:'bob', :'d3', '別的菜') as c_other \gset
select pg_temp.cook(:'bob', :'d2', '只有自己', 'private') as c_private \gset
select pg_temp.cook(:'alice', :'d1', '我自己的') as c_mine \gset

-- 同一道菜：alice 早就想做（比 bob 的紀錄早）
select pg_temp.wish(:'alice', '蒜頭雞湯', :'d1', null, null, now() - interval '5 days') as w_dish \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'wish_id', :'w_dish', '同一道菜對得到');
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'relation', 'same_name', '菜名對到是 same_name');
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '不同的菜沒有');
select is(pg_temp.mine(:'alice', :'c_mine'), 'null'::jsonb, '自己的紀錄沒有');

-- 同一個網址（想做和紀錄都沒有一道菜）
select pg_temp.wish(:'alice', '網址的菜', null, :'ua') as w_url \gset
select is(pg_temp.mine(:'alice', :'c_url') ->> 'relation', 'same_dish', '同一個來源是 same_dish');
select is(pg_temp.mine(:'alice', :'c_url') ->> 'wish_id', :'w_url', '同一個網址對得到');
select pg_temp.wish(:'alice', '別的網址', null, :'ub');
select is(pg_temp.mine(:'alice', :'c_other'), 'null'::jsonb, '網址不同沒有');

-- 看了這筆才收進來的：從這筆收進來的優先，就算比較早收進來
select pg_temp.wish(:'alice', '蒜頭雞湯', null, null, :'c_dish', now() - interval '10 days') as w_from \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'wish_id', :'w_from', '從這筆收進來的優先');
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'relation', 'from_this', '是 from_this');

-- 沒有從這筆收進來的時候，取最近收進來的那則
update public.wishes set deleted_at = now() where id = :'w_from';
select pg_temp.wish(:'alice', '蒜頭雞湯 2', :'d1', null, null, now() - interval '1 day') as w_newer \gset
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'wish_id', :'w_newer', '沒有 from_this 取最近收進來的');
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'relation', 'same_name', '刪掉的 from_this 不算');

-- 做過了的不算：標成做過了、寫出的紀錄還在
update public.wishes set done_at = now() where id in (:'w_dish', :'w_newer');
select is(pg_temp.mine(:'alice', :'c_dish'), 'null'::jsonb, '都標成做過了就沒有');
update public.wishes set done_at = null where id = :'w_dish';
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'wish_id', :'w_dish', '還沒做過的那則才算');
update public.wishes set cooked_cook_id = :'c_mine' where id = :'w_dish';
select is(pg_temp.mine(:'alice', :'c_dish'), 'null'::jsonb, '寫出的紀錄還在就算做過了');
update public.cooks set deleted_at = now() where id = :'c_mine';
select is(pg_temp.mine(:'alice', :'c_dish') ->> 'wish_id', :'w_dish', '寫出的紀錄刪掉了又算還沒做過');
update public.cooks set deleted_at = null where id = :'c_mine';

-- 別人的想做不會對給 alice
select pg_temp.wish(:'carol', '蒜頭雞湯', :'d1') as w_carol \gset
update public.wishes set deleted_at = now() where user_id = :'alice';
select is(pg_temp.mine(:'alice', :'c_dish'), 'null'::jsonb, 'alice 沒有想做就沒有，不會拿到 carol 的');
select is(pg_temp.mine(:'carol', :'c_dish') ->> 'wish_id', :'w_carol', 'carol 看到自己的');

-- cook_my_wish：一筆紀錄頁
update public.wishes set deleted_at = null where id = :'w_dish';
update public.wishes set cooked_cook_id = null where id = :'w_dish';
select is(pg_temp.rpc(:'alice', :'c_dish'), jsonb_build_array(jsonb_build_object('wish_id', :'w_dish'::uuid, 'relation', 'same_name')), 'cook_my_wish 對得到');
select is(pg_temp.rpc(:'alice', :'c_mine'), '[]'::jsonb, 'cook_my_wish：自己的紀錄回零列');
select pg_temp.wish(:'alice', '只有自己', :'d2') as w_priv \gset
select is(pg_temp.rpc(:'alice', :'c_private'), '[]'::jsonb, 'cook_my_wish：看不到的紀錄回零列');
select is(pg_temp.rpc(:'dave', :'c_dish'), '[]'::jsonb, 'cook_my_wish：不是好友（看不到）回零列');
select is(pg_temp.rpc(:'bob', :'c_dish'), '[]'::jsonb, 'cook_my_wish：作者本人回零列');

select * from finish();
rollback;
