-- 2-39 朋友的頁面：person_page、person_dishes、person_wishes 的權限與內容
-- a 是看的人；b 是好友；c 是 b 的朋友（a 的朋友的朋友）；d 和 a 是好友但被 a 封鎖（封鎖後好友關係還在也要擋）；
-- e 是好友但帳號停用；f 是好友但封鎖了 a
begin;
select plan(33);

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
update public.user_identities set bio = '週末才下廚' where user_id = :'b';

select id as dish_x from public.dishes order by id limit 1 \gset

select private.uuid_v7() as vx \gset
select private.uuid_v7() as vy \gset
select private.uuid_v7() as vz \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by, venue_user_id) values
  (:'vx', :'b', :'dish_x', 'dictionary', :'b'),
  (:'vy', :'b', null, null, :'b'),
  (:'vz', :'b', null, null, :'b');

-- vx：舊的一筆朋友看得到、標星的那筆設為只有自己、最新一筆刪掉了；vy：只有自己；vz：草稿
select private.uuid_v7() as x_old \gset
select private.uuid_v7() as x_star \gset
select private.uuid_v7() as x_del \gset
select private.uuid_v7() as y_priv \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at, deleted_at) values
  (:'x_old', :'b', :'vx', 'B看得到的', '2026-11-01', 'published', 'friends', now() - interval '3 days', null),
  (:'x_star', :'b', :'vx', 'B標星但只有自己', '2026-11-05', 'published', 'private', now() - interval '2 days', null),
  (:'x_del', :'b', :'vx', 'B刪掉的', '2026-11-09', 'published', 'friends', now() - interval '1 day', now()),
  (:'y_priv', :'b', :'vy', 'B私人菜', '2026-11-10', 'published', 'private', now(), null);
insert into public.cooks (id, user_id, version_id, title, cooked_on) values (private.uuid_v7(), :'b', :'vz', 'B草稿', '2026-11-11');
update public.versions set starred_cook_id = :'x_star' where id = :'vx';

-- 想做：w1、w2 分享、w3 沒分享、w4 分享後刪掉、w5 分享後又取消
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w4 \gset
select private.uuid_v7() as w5 \gset
insert into public.wishes (id, user_id, title, note, shared_to_feed, share_text) values
  (:'w1', :'b', '薑母鴨', 'B的私人備註', true, '冬天到了'),
  (:'w2', :'b', '茶碗蒸', null, true, null),
  (:'w3', :'b', '沒分享的', null, false, null),
  (:'w4', :'b', '刪掉的', null, true, null),
  (:'w5', :'b', '收回的', null, true, null);
update public.wishes set deleted_at = now() where id = :'w4';
update public.wishes set shared_to_feed = false where id = :'w5';
update public.posts set published_at = timestamptz '2026-11-01 12:00+08' where id = :'w1';
update public.posts set published_at = timestamptz '2026-11-02 12:00+08' where id = :'w2';

---------------------------------------------------------------------------
-- 好友看得到的內容
---------------------------------------------------------------------------
select tests.login_as(:'a');
select results_eq(
  format('select display_name, bio, muted from public.person_page(%L)', :'b'),
  $$values ('b'::text, '週末才下廚'::text, false)$$,
  '頂端：暱稱、自我介紹、沒設不看動態'
);
select is((select count(*)::int from public.person_dishes(:'b')), 1, '做過的：只有看得到的那一道（只有自己、草稿的菜不算）');
select is((select cover_cook_id from public.person_dishes(:'b')), :'x_old'::uuid, '標星那筆看不到：封面用看得到的最近一筆');
select is((select last_title from public.person_dishes(:'b')), 'B看得到的', '最近一次不含刪掉的與只有自己的');
select is((select cook_count from public.person_dishes(:'b')), 1, '次數只算看得到的');
select is((select versions -> 0 ->> 'starred' from public.person_dishes(:'b')), 'false', '看不到的標星不會讓封面有星號');
select is((select versions -> 0 ->> 'name' from public.person_dishes(:'b')), 'B看得到的', '版本名字不會用到看不到的菜名');
select is((select dish_id from public.person_dishes(:'b')), :'dish_x', '帶字典的菜');

select results_eq(
  format('select post_id from public.person_wishes(%L)', :'b'),
  format('values (%L::uuid), (%L::uuid)', :'w2', :'w1'),
  '想做：只有分享中、沒刪除的，最新的在前'
);
select is((select wish ->> 'share_text' from public.person_wishes(:'b') where post_id = :'w1'), '冬天到了', '帶動態的話');
select is((select count(*)::int from public.person_wishes(:'b') where wish ? 'note'), 0, '不回備註');
select is((select author_name from public.person_wishes(:'b') limit 1), 'b', '作者暱稱');
select is((select has_more from public.person_wishes(:'b', p_limit => 1)), true, '還有下一頁');
select is(
  (select post_id from public.person_wishes(:'b', timestamptz '2026-11-02 12:00+08', :'w2', 1)),
  :'w1'::uuid, '游標拿到下一頁'
);
select is(
  (select has_more from public.person_wishes(:'b', timestamptz '2026-11-02 12:00+08', :'w2', 1)),
  false, '最後一頁'
);
select throws_ok(
  format('select * from public.person_wishes(%L, now(), null)', :'b'), '22023', null, '游標要兩個一起給'
);

-- 不看動態只影響動態，不影響朋友的頁面
reset role;
insert into public.friend_preferences (user_id, friend_id, mute_feed) values (:'a', :'b', true);
select tests.login_as(:'a');
select is((select muted from public.person_page(:'b')), true, '設了不看動態：muted');
select is((select count(*)::int from public.person_wishes(:'b')), 2, '不看動態的朋友，頁面上照常看得到');

---------------------------------------------------------------------------
-- 打不開的人：三個函式都回零列
---------------------------------------------------------------------------
create function pg_temp.person_rows(p_user uuid) returns integer language sql as $$
  select (select count(*) from public.person_page(p_user))::int
       + (select count(*) from public.person_dishes(p_user))::int
       + (select count(*) from public.person_wishes(p_user))::int;
$$;

-- 讓下面的人都有東西可看，零列才代表擋住了
reset role;
select private.uuid_v7() as vc \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as ve \gset
select private.uuid_v7() as vf \gset
insert into public.versions (id, user_id, venue_user_id) values
  (:'vc', :'c', :'c'), (:'vd', :'d', :'d'), (:'ve', :'e', :'e'), (:'vf', :'f', :'f');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (private.uuid_v7(), :'c', :'vc', 'C的菜', '2026-11-01', 'published', 'friends', now()),
  (private.uuid_v7(), :'d', :'vd', 'D的菜', '2026-11-01', 'published', 'friends', now()),
  (private.uuid_v7(), :'e', :'ve', 'E的菜', '2026-11-01', 'published', 'friends', now()),
  (private.uuid_v7(), :'f', :'vf', 'F的菜', '2026-11-01', 'published', 'friends', now());

select tests.login_as(:'a');
select is(pg_temp.person_rows(:'c'), 0, '朋友的朋友');
select is(pg_temp.person_rows(:'d'), 0, '我封鎖的人');
select is(pg_temp.person_rows(:'f'), 0, '封鎖我的人');
select is(pg_temp.person_rows(:'e'), 0, '帳號停用的人');
select is(pg_temp.person_rows(:'a'), 0, '自己');
select is(pg_temp.person_rows(private.uuid_v7()), 0, '不存在的人');

select tests.login_as(:'c');
select is(pg_temp.person_rows(:'a'), 0, '不是好友（朋友的朋友反方向）');

-- 移除好友之後
reset role;
delete from public.friendships where user_low_id = least(:'a'::uuid, :'b'::uuid) and user_high_id = greatest(:'a'::uuid, :'b'::uuid);
select tests.login_as(:'a');
select is(pg_temp.person_rows(:'b'), 0, '移除好友後');

-- 呼叫者帳號停用
select tests.login_as(:'e');
select throws_ok(format('select * from public.person_page(%L)', :'b'), '42501', null, '停用的帳號不能呼叫');
select tests.logout();

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select is(has_function_privilege('anon', 'public.person_page(uuid)', 'execute'), false, '沒登入不能呼叫 person_page');
select is(has_function_privilege('anon', 'public.person_dishes(uuid)', 'execute'), false, '沒登入不能呼叫 person_dishes');
select is(
  has_function_privilege('anon', 'public.person_wishes(uuid, timestamptz, uuid, integer)', 'execute'),
  false, '沒登入不能呼叫 person_wishes'
);
select is(has_function_privilege('authenticated', 'private.dishes_of(uuid, uuid)', 'execute'), false, '不能指定看的人直接查');

-- 模擬雲端：service_role 沒有任何資料表的預設權限，這幾個函式也不給它
revoke all on all tables in schema public from service_role;
select is(has_function_privilege('service_role', 'public.person_dishes(uuid)', 'execute'), false, '服務權限不能呼叫');

-- my_dishes 改用同一個分組函式後，本人照樣看得到自己的全部（含只有自己的）
select tests.login_as(:'b');
select is((select count(*)::int from public.my_dishes()), 2, '本人的我的菜含只有自己的');

select * from finish();
rollback;
