-- 2-74 大頭貼跟著資料帶：avatar_paths（照 photos 的 RLS）、feed_page 的 avatars、my_friends 的 avatar_path
-- alice 是看的人：和 bob、erin、frank 是好友（erin 沒設大頭貼）；carol 是 bob 的好友（對 alice 是朋友的朋友，照身分的規則看得到）；dave 誰都不是
begin;
select plan(19);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset
select tests.create_user('dave@zhusha.test') as dave \gset
select tests.create_user('erin@zhusha.test') as erin \gset
select tests.create_user('frank@zhusha.test') as frank \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values (:'alice'::uuid, :'bob'::uuid), (:'alice'::uuid, :'erin'::uuid), (:'alice'::uuid, :'frank'::uuid), (:'bob'::uuid, :'carol'::uuid)) f(a, b);

-- 頭像資料列（路徑照 photos_paths_match）
create function pg_temp.set_avatar(p_user uuid) returns text language plpgsql as $$
declare
  v_id uuid := private.uuid_v7();
  v_path text;
begin
  v_path := 'users/' || p_user || '/avatar/' || v_id || '.webp';
  insert into storage.objects (bucket_id, name) values ('photos', v_path);
  insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height)
    values (v_id, p_user, 'avatar', p_user, v_path, v_path, v_path, 400, 400);
  return v_path;
end;
$$;
select pg_temp.set_avatar(:'alice') as pa \gset
select pg_temp.set_avatar(:'bob') as pb \gset
select pg_temp.set_avatar(:'carol') as pc \gset
select pg_temp.set_avatar(:'dave') as pd \gset
select pg_temp.set_avatar(:'frank') as pf \gset

create function pg_temp.paths(p_viewer uuid, p_ids uuid[]) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_object_agg(r.user_id::text, r.thumb_path), '{}'::jsonb) into v from public.avatar_paths(p_ids) r;
  perform tests.logout();
  return v;
end;
$$;

---------------------------------------------------------------------------
-- avatar_paths：看得到誰照 RLS
---------------------------------------------------------------------------
select is(pg_temp.paths(:'alice', array[:'alice', :'bob', :'carol', :'dave', :'erin', :'frank']::uuid[]),
  jsonb_build_object(:'alice', :'pa', :'bob', :'pb', :'carol', :'pc', :'frank', :'pf'),
  '本人、好友、朋友的朋友（看得到身分的人）拿得到；陌生人看不到；沒設大頭貼的沒有');
select is(pg_temp.paths(:'dave', array[:'alice', :'bob', :'dave']::uuid[]),
  jsonb_build_object(:'dave', :'pd'), '陌生人只拿得到自己的');
select is(pg_temp.paths(:'alice', '{}'), '{}'::jsonb, '空的清單回空');
select is(pg_temp.paths(:'alice', null), '{}'::jsonb, 'null 回空');
select is(pg_temp.paths(:'carol', array[:'bob', :'alice']::uuid[]), jsonb_build_object(:'bob', :'pb', :'alice', :'pa'), '好友與朋友的朋友互相看得到');

-- 同一批人用 photos 直接讀的結果和 avatar_paths 一樣
select tests.login_as(:'alice');
select is((select coalesce(jsonb_object_agg(p.user_id::text, p.thumb_path), '{}'::jsonb) from public.photos p
  where p.owner_type = 'avatar' and p.user_id = any (array[:'alice', :'bob', :'carol', :'dave', :'erin', :'frank']::uuid[])),
  pg_temp.paths(:'alice', array[:'alice', :'bob', :'carol', :'dave', :'erin', :'frank']::uuid[]),
  '和直接讀 photos 的結果一樣');
select tests.logout();

select throws_ok($$set local role anon; select * from public.avatar_paths('{}')$$, '42501', null, '匿名不能呼叫');
reset role;

---------------------------------------------------------------------------
-- private.avatar_map：和 RLS 的結果一樣（以 alice 的身分）
---------------------------------------------------------------------------
select set_config('request.jwt.claims', json_build_object('sub', :'alice', 'role', 'authenticated')::text, true);
select is(private.avatar_map(array[:'alice', :'bob', :'carol', :'dave', :'erin', :'frank']::uuid[]),
  jsonb_build_object(:'alice', :'pa', :'bob', :'pb', :'carol', :'pc', :'dave', null, :'erin', null, :'frank', :'pf'),
  'avatar_map：看得到的有路徑，看不到或沒設的是 null（和 avatar_paths 一致）');
select is(private.avatar_map('{}'), '{}'::jsonb, 'avatar_map：空的清單回空');
select is(private.avatar_map(array[null, :'bob']::uuid[]), jsonb_build_object(:'bob', :'pb'), 'avatar_map：略過 null');
select set_config('request.jwt.claims', '', true);

---------------------------------------------------------------------------
-- my_friends：多回 avatar_path
---------------------------------------------------------------------------
create function pg_temp.friends_of(p_viewer uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select coalesce(jsonb_object_agg(f.friend_id::text, f.avatar_path), '{}'::jsonb) into v from public.my_friends() f;
  perform tests.logout();
  return v;
end;
$$;
select is(pg_temp.friends_of(:'alice'),
  jsonb_build_object(:'bob', :'pb', :'erin', null, :'frank', :'pf'),
  'my_friends：好友的大頭貼路徑，沒設的是 null');
select tests.login_as(:'alice');
select ok((select bool_and(f.display_name is not null) from public.my_friends() f), 'my_friends：原本的欄位照舊');
select tests.logout();

---------------------------------------------------------------------------
-- feed_page：avatars（每張卡片上的人 → 路徑）
---------------------------------------------------------------------------
create temp table dd as select row_number() over (order by id) as n, id from (select id from public.dishes order by id limit 2) x;
select id as d1 from dd where n = 1 \gset

create function pg_temp.cook(p_user uuid, p_title text, p_dish text) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
    values (v_ver, p_user, p_dish, 'dictionary', p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), current_date, 'friends', 'published', now());
  return v_cook;
end;
$$;
select pg_temp.cook(:'bob', '蒜頭雞湯', :'d1') as c_bob \gset
select pg_temp.cook(:'frank', '蒜頭雞湯', :'d1') as c_frank \gset
select pg_temp.cook(:'erin', '蔥油餅', :'d1') as c_erin \gset

create function pg_temp.feed_avatars(p_viewer uuid, p_post uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.avatars into v from public.feed_page(null, null, 50) f where f.post_id = p_post;
  perform tests.logout();
  return v;
end;
$$;
select is((pg_temp.feed_avatars(:'alice', :'c_bob') -> :'bob'), to_jsonb(:'pb'::text), 'feed_page：作者的大頭貼路徑');
select ok((pg_temp.feed_avatars(:'alice', :'c_bob') ? :'frank'), 'feed_page：也做過的朋友也帶著');
select is((pg_temp.feed_avatars(:'alice', :'c_bob') -> :'frank'), to_jsonb(:'pf'::text), 'feed_page：也做過的朋友的路徑');
select is(pg_temp.feed_avatars(:'alice', :'c_erin'), jsonb_build_object(:'erin', null, :'bob', :'pb', :'frank', :'pf'),
  'feed_page：沒設大頭貼的作者是 null（和同一道菜的其他朋友一起帶）');

-- 封鎖之後：不再帶對方的路徑
select tests.login_as(:'alice');
select lives_ok(format($$select public.block_user('%s')$$, :'frank'), 'alice 封鎖 frank');
select tests.logout();
select is(pg_temp.paths(:'alice', array[:'frank']::uuid[]), '{}'::jsonb, '封鎖之後 avatar_paths 拿不到');
select is(pg_temp.friends_of(:'alice'), jsonb_build_object(:'bob', :'pb', :'erin', null), '封鎖之後 my_friends 沒有他');

select * from finish();
rollback;
