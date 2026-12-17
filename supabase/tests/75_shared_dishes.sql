-- 2-40 朋友的頁面「我們之間」：shared_dishes 的權限與分組
-- a 是看的人；b 是好友；c 是 b 的朋友（a 的朋友的朋友）；d 和 a 是好友但被 a 封鎖；
-- e 是好友但帳號停用；f 是好友但封鎖了 a
begin;
select plan(29);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'a'::uuid, :'b'::uuid), (:'b'::uuid, :'c'::uuid), (:'a'::uuid, :'d'::uuid), (:'a'::uuid, :'e'::uuid), (:'a'::uuid, :'f'::uuid)) v(x, y);
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'d'), (:'f', :'a');
update public.user_profiles set status = 'suspended' where user_id = :'e';

-- 十道字典的菜
create temp table dd as select row_number() over (order by id) as n, id, name from (select id, name from public.dishes order by id limit 10) x;
select id as d1, name as n1 from dd where n = 1 \gset
select id as d2, name as n2 from dd where n = 2 \gset
select id as d3, name as n3 from dd where n = 3 \gset
select id as d4, name as n4 from dd where n = 4 \gset
select id as d5, name as n5 from dd where n = 5 \gset
select id as d6, name as n6 from dd where n = 6 \gset
select id as d7, name as n7 from dd where n = 7 \gset
select id as d8, name as n8 from dd where n = 8 \gset
select id as d9, name as n9 from dd where n = 9 \gset
select id as d10, name as n10 from dd where n = 10 \gset

select private.uuid_v7() as ux \gset
select private.uuid_v7() as uy \gset
select private.uuid_v7() as uz \gset
select private.uuid_v7() as uw \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status, thumbnail_url) values
  (:'ux', 'web:t.example/x', 'https://t.example/x', 'article', 't.example', 'ok', 'https://t.example/x.jpg'),
  (:'uy', 'web:t.example/y', 'https://t.example/y', 'article', 't.example', 'ok', 'https://t.example/y.jpg'),
  (:'uz', 'web:t.example/z', 'https://t.example/z', 'article', 't.example', 'ok', null),
  (:'uw', 'web:t.example/w', 'https://t.example/w', 'article', 't.example', 'ok', null);

-- 一筆紀錄一個版本
-- 有給一道菜時，菜名就用字典的名稱（同一道菜看菜名，不看版本的 dish_id）
create function pg_temp.cook(
  p_user uuid, p_dish text, p_title text,
  p_visibility text default 'friends', p_status text default 'published', p_deleted boolean default false
) returns uuid language plpgsql as $$
declare
  v_version uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id)
  values (v_version, p_user, p_dish, case when p_dish is not null then 'dictionary' end, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at, deleted_at)
  values (v_cook, p_user, v_version, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), '2026-11-01', p_status, p_visibility,
          case when p_status = 'published' then now() end, case when p_deleted then now() end);
  return v_cook;
end;
$$;

create function pg_temp.wish(
  p_user uuid, p_dish text, p_title text, p_shared boolean,
  p_ancestor uuid default null, p_done boolean default false, p_cooked uuid default null, p_deleted boolean default false
) returns uuid language plpgsql as $$
declare
  v_wish uuid := private.uuid_v7();
begin
  insert into public.wishes (id, user_id, title, dish_id, ancestor_id, shared_to_feed, done_at, cooked_cook_id)
  values (v_wish, p_user, coalesce((select d.name from public.dishes d where d.id = p_dish), p_title), p_dish, p_ancestor, p_shared, case when p_done then now() end, p_cooked);
  if p_deleted then
    update public.wishes set deleted_at = now() where id = v_wish;
  end if;
  return v_wish;
end;
$$;

-- d1 兩邊都做過（我的是只有自己），兩邊也都還想做：只進「都做過」
select pg_temp.cook(:'b', :'d1', 'B的一') as b1 \gset
select pg_temp.cook(:'a', :'d1', 'A的一', 'private') as a1 \gset
select pg_temp.wish(:'b', :'d1', 'B想做一', true);
select pg_temp.wish(:'a', :'d1', 'A想做一', false);
-- d2 他的紀錄只有自己：不算
select pg_temp.cook(:'b', :'d2', 'B私人', 'private');
select pg_temp.cook(:'a', :'d2', 'A的二');
-- d3 他做過、我沒分享的想做
select pg_temp.cook(:'b', :'d3', 'B的三') as b3 \gset
select pg_temp.wish(:'a', :'d3', 'A想做三', false) as a3 \gset
-- d4 他沒分享的想做：不算
select pg_temp.wish(:'b', :'d4', 'B沒分享四', false);
select pg_temp.cook(:'a', :'d4', 'A的四');
-- d5 他刪掉的紀錄與想做：不算
select pg_temp.cook(:'b', :'d5', 'B刪掉五', 'friends', 'published', true);
select pg_temp.wish(:'b', :'d5', 'B刪掉想做五', true, null, false, null, true);
select pg_temp.cook(:'a', :'d5', 'A的五');
-- d6 我的草稿：不算
select pg_temp.cook(:'a', :'d6', 'A草稿六', 'friends', 'draft');
select pg_temp.cook(:'b', :'d6', 'B的六');
-- d10 我刪掉的想做與紀錄：不算
select pg_temp.cook(:'b', :'d10', 'B的十');
select pg_temp.wish(:'a', :'d10', 'A刪掉想做十', false, null, false, null, true);
select pg_temp.cook(:'a', :'d10', 'A刪掉十', 'friends', 'published', true);

-- 網址 x：他想做、我做過（兩邊都沒有一道菜）
select pg_temp.wish(:'b', null, 'B的X食譜', true, :'ux') as bx \gset
select pg_temp.cook(:'a', null, 'A照X做的') as ax \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'ax', 'ancestor', :'ux');
-- 網址 y：都想做（我的沒分享）
select pg_temp.wish(:'b', null, 'B的Y食譜', true, :'uy') as by_ \gset
select pg_temp.wish(:'a', null, 'A的Y食譜', false, :'uy') as ay \gset
-- 網址 z：他標成做過了、我想做
select pg_temp.wish(:'b', null, 'B做過Z', true, :'uz', true) as bz \gset
select pg_temp.wish(:'a', null, 'A想做Z', false, :'uz') as az \gset
-- 網址 w：我的紀錄有一道菜 d7，他的想做沒有一道菜、同一個網址
select pg_temp.cook(:'a', :'d7', 'A的七') as a7 \gset
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'a7', 'ancestor', :'uw');
select pg_temp.wish(:'b', null, 'B的W食譜', true, :'uw') as bw \gset
-- 菜名一樣，字典沒有、也沒有網址：同一道
select pg_temp.wish(:'b', null, '同名菜', true);
select pg_temp.wish(:'a', null, '同名菜', true);
-- d8 他標成做過了的想做，寫出的紀錄只有自己
select pg_temp.cook(:'b', :'d8', 'B的八私人', 'private') as b8 \gset
select pg_temp.wish(:'b', :'d8', 'B想做八', true, null, false, :'b8') as bw8 \gset
select pg_temp.wish(:'a', :'d8', 'A想做八', false) as a8 \gset
-- d9 他的想做寫出的紀錄後來刪掉了：又算想做
select pg_temp.cook(:'b', :'d9', 'B刪掉九', 'friends', 'published', true) as b9 \gset
select pg_temp.wish(:'b', :'d9', 'B想做九', true, null, false, :'b9') as bw9 \gset
select pg_temp.wish(:'a', :'d9', 'A想做九', false);

-- 代表照：d1 兩邊各兩張，取第一張
create function pg_temp.photo(p_user uuid, p_cook uuid, p_order int) returns void language plpgsql as $$
declare
  v_id uuid := private.uuid_v7();
  v_base text := format('users/%s/%s', p_user, v_id);
begin
  insert into storage.objects (bucket_id, name)
  select 'photos', v_base || x.suffix from (values ('.webp'), ('_feed.webp'), ('_thumb.webp')) x(suffix);
  insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
  values (v_id, p_user, 'cook', p_cook, p_order, v_base || '.webp', v_base || '_feed.webp', v_base || '_thumb.webp', 100, 100);
end;
$$;
select pg_temp.photo(:'b', :'b1', 1);
select pg_temp.photo(:'b', :'b1', 0);
select pg_temp.photo(:'a', :'a1', 0);
select pg_temp.photo(:'b', :'b8', 0);
select thumb_path as b1_thumb from public.photos where owner_id = :'b1' and sort_order = 0 \gset
select thumb_path as a1_thumb from public.photos where owner_id = :'a1' and sort_order = 0 \gset

---------------------------------------------------------------------------
-- 分組
---------------------------------------------------------------------------
select tests.login_as(:'a');
create temp table r as select * from public.shared_dishes(:'b');

select bag_eq(
  'select kind, dish_name from r',
  format(
    $$values ('both_cooked', %L),
             ('i_cooked_they_want', 'B的X食譜'),
             ('i_cooked_they_want', 'B的W食譜'),
             ('they_cooked_i_want', %L),
             ('they_cooked_i_want', 'B做過Z'),
             ('they_cooked_i_want', %L),
             ('both_want', 'B的Y食譜'),
             ('both_want', '同名菜'),
             ('both_want', %L)$$,
    :'n1', :'n3', :'n8', :'n9'
  ),
  '四組：只列算得到的菜，同一道菜只出現一次'
);
select results_eq(
  $$select kind from public.shared_dishes((select user_id from public.user_identities where display_name = 'b'))$$,
  $$values ('both_cooked'), ('i_cooked_they_want'), ('i_cooked_they_want'), ('they_cooked_i_want'),
           ('they_cooked_i_want'), ('they_cooked_i_want'), ('both_want'), ('both_want'), ('both_want')$$,
  '照組的順序回'
);

select results_eq(
  format('select their_cook_id, my_cook_id, their_wish_id, my_wish_id from r where dish_name = %L', :'n1'),
  format('values (%L::uuid, %L::uuid, null::uuid, null::uuid)', :'b1', :'a1'),
  '都做過：兩邊給紀錄，我只有自己的也算'
);
select results_eq(
  format('select their_thumb_path, my_thumb_path from r where dish_name = %L', :'n1'),
  format('values (%L::text, %L::text)', :'b1_thumb', :'a1_thumb'),
  '縮圖是第一張照片'
);
select results_eq(
  format('select their_cook_id, my_wish_id, my_cook_id from r where dish_name = %L', :'n3'),
  format('values (%L::uuid, %L::uuid, null::uuid)', :'b3', :'a3'),
  '他做過、我沒分享的想做也算'
);
select results_eq(
  format('select kind, their_wish_id, my_cook_id, their_thumb_url from r where dish_name = %L', 'B的X食譜'),
  format('values (%L, %L::uuid, %L::uuid, %L)', 'i_cooked_they_want', :'bx', :'ax', 'https://t.example/x.jpg'),
  '沒有一道菜：用網址對上，想做的縮圖是祖先的'
);
select is((select my_thumb_url from r where dish_name = 'B的X食譜'), 'https://t.example/x.jpg', '紀錄沒有照片時也退回祖先縮圖');
select results_eq(
  format('select kind, their_wish_id, my_wish_id, their_thumb_url from r where dish_name = %L', 'B的Y食譜'),
  format('values (%L, %L::uuid, %L::uuid, %L)', 'both_want', :'by_', :'ay', 'https://t.example/y.jpg'),
  '用 ancestor_id 對上的兩則想做'
);
select results_eq(
  format('select kind, their_wish_id, my_wish_id, their_thumb_url from r where dish_name = %L', 'B做過Z'),
  format('values (%L, %L::uuid, %L::uuid, null::text)', 'they_cooked_i_want', :'bz', :'az'),
  '標成做過了的想做算做過；沒有縮圖回空'
);
select results_eq(
  format('select kind, their_wish_id, my_cook_id from r where dish_name = %L', 'B的W食譜'),
  format('values (%L, %L::uuid, %L::uuid)', 'i_cooked_they_want', :'bw', :'a7'),
  '沒有一道菜的想做，和同一個網址的那道菜算同一道'
);
select results_eq(
  format('select kind, their_wish_id, their_cook_id, their_thumb_path from r where dish_name = %L', :'n8'),
  format('values (%L, %L::uuid, null::uuid, null::text)', 'they_cooked_i_want', :'bw8'),
  '他寫出的紀錄只有自己：算做過，但不給那筆紀錄和照片'
);
select results_eq(
  format('select kind, their_wish_id from r where dish_name = %L', :'n9'),
  format('values (%L, %L::uuid)', 'both_want', :'bw9'),
  '寫出的紀錄刪掉了：回到想做'
);
select is((select count(*)::int from r where dish_name = :'n2'), 0, '他只有自己的紀錄不算');
select is((select count(*)::int from r where dish_name = :'n4'), 0, '他沒分享的想做不算');
select is((select count(*)::int from r where dish_name = :'n5'), 0, '他刪掉的紀錄與想做不算');
select is((select count(*)::int from r where dish_name = :'n6'), 0, '我的草稿不算');
select is((select count(*)::int from r where dish_name = :'n10'), 0, '我刪掉的紀錄與想做不算');
select is((select count(*)::int from r where dish_name = '同名菜'), 1, '菜名一模一樣算同一道，字典沒有也算');

-- 寫出的紀錄我看得到：用那筆紀錄
reset role;
update public.cooks set visibility = 'friends' where id = :'b8';
select tests.login_as(:'a');
select results_eq(
  format('select their_cook_id, their_wish_id from public.shared_dishes(%L) where dish_name = %L', :'b', :'n8'),
  format('values (%L::uuid, null::uuid)', :'b8'),
  '寫出的紀錄看得到：給紀錄'
);

---------------------------------------------------------------------------
-- 打不開的人：回零列
---------------------------------------------------------------------------
-- 讓下面的人都和我有一樣的菜，零列才代表擋住了
reset role;
select pg_temp.cook(:'c', :'d1', 'C的一');
select pg_temp.cook(:'d', :'d1', 'D的一');
select pg_temp.cook(:'e', :'d1', 'E的一');
select pg_temp.cook(:'f', :'d1', 'F的一');
select tests.login_as(:'a');
select is((select count(*)::int from public.shared_dishes(:'c')), 0, '朋友的朋友');
select is((select count(*)::int from public.shared_dishes(:'d')), 0, '我封鎖的人');
select is((select count(*)::int from public.shared_dishes(:'f')), 0, '封鎖我的人');
select is((select count(*)::int from public.shared_dishes(:'e')), 0, '帳號停用的人');
select is((select count(*)::int from public.shared_dishes(:'a')), 0, '自己');

-- 移除好友之後
reset role;
delete from public.friendships where user_low_id = least(:'a'::uuid, :'b'::uuid) and user_high_id = greatest(:'a'::uuid, :'b'::uuid);
select tests.login_as(:'a');
select is((select count(*)::int from public.shared_dishes(:'b')), 0, '移除好友後');

select tests.login_as(:'e');
select throws_ok(format('select * from public.shared_dishes(%L)', :'b'), '42501', null, '停用的帳號不能呼叫');
select tests.logout();

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), false, '沒登入不能呼叫');
select is(has_function_privilege('authenticated', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), true, '登入的人可以呼叫');

-- 模擬雲端：service_role 沒有任何資料表的預設權限，這個函式也不給它
revoke all on all tables in schema public from service_role;
select is(has_function_privilege('service_role', 'public.shared_dishes(uuid, text, integer, jsonb)', 'execute'), false, '服務權限不能呼叫');

select * from finish();
rollback;
