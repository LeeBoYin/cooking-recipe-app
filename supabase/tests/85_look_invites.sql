-- 2-49 發佈時私下請朋友來看（02 K〈請朋友來看〉、I、05 CookLookInvite、16）
-- A 是作者。B、C、M（不收 A 的邀請）、S（關掉整類）、K（封鎖 A，好友列還在）、R（草稿後解除好友）是 A 的好友；D 不是。
begin;
select plan(52);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('s@zhusha.test') as s \gset
select tests.create_user('k@zhusha.test') as k \gset
select tests.create_user('r@zhusha.test') as r \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'a'::uuid, u), greatest(:'a'::uuid, u), 'accepted', :'a', 'invite', now()
  from unnest(array[:'b', :'c', :'m', :'s', :'k', :'r']::uuid[]) u;

select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c3 \gset
select private.uuid_v7() as v1 \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'a', p, x)
from (values (:'p1'), (:'p2'), (:'p3')) t (p), (values (''), ('_feed'), ('_thumb')) y (x);

-- save_cook 要帶的照片
create function tests.one_photo(p_id uuid) returns jsonb language sql as
$$ select jsonb_build_array(jsonb_build_object('id', p_id, 'width', 100, 'height', 100)) $$;
grant execute on function tests.one_photo(uuid) to authenticated;

-- M 不收 A 的邀請；S 關掉整類
select tests.login_as(:'m');
select lives_ok(format($$select public.set_friend_look_muted('%s', true)$$, :'a'), 'M 不收 A 的邀請');
select is((select look_muted from public.my_friends() where friend_id = :'a'), true, 'my_friends 回 look_muted');
select is((select muted from public.my_friends() where friend_id = :'a'), false, '不收邀請不影響不看動態');
select is((select look_muted from public.person_page(:'a')), true, 'person_page 回 look_muted');
select tests.logout();
select tests.login_as(:'s');
select lives_ok($$update public.user_settings set notify = notify || '{"look_invite": false}' where user_id = auth.uid()$$, 'S 關掉「朋友請我來看」');
select tests.logout();

select tests.login_as(:'d');
select throws_ok(format($$select public.set_friend_look_muted('%s', true)$$, :'a'), 'P0002', 'not_friends', '不是好友不能設');
select tests.logout();

---------------------------------------------------------------------------
-- 存草稿
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "紅燒肉"}', p_look_invites => array['%s']::uuid[])$$, :'c1', :'d'),
  '22023', 'invalid_argument: look_invites', '不能請非好友');
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "紅燒肉"}', p_look_invites => array['%s']::uuid[])$$, :'c1', :'a'),
  '22023', 'invalid_argument: look_invites', '不能請自己');
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "紅燒肉"}', p_look_invites => array[null]::uuid[])$$, :'c1'),
  '22023', 'invalid_argument: look_invites', '不能放空值');
select is((select count(*)::int from public.cooks where id = :'c1'), 0, '失敗時整份草稿都沒存');

select lives_ok(format($$select public.save_cook('%s', null, '{"title": "紅燒肉"}', jsonb_build_object('id', '%s', 'new', true), tests.one_photo('%s'), null,
    array['%s', '%s', '%s', '%s', '%s', '%s', '%s']::uuid[])$$,
  :'c1', :'v1', :'p1', :'b', :'b', :'c', :'m', :'s', :'k', :'r'), '存草稿帶邀請清單（重複的只記一次）');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 6, '作者讀得到自己紀錄的清單');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1' and notified_at is null), 6, '草稿還沒通知');

-- 沒帶 p_look_invites（舊版 App）：清單不動
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"body": "慢燉"}')$$, :'c1', :'c1'), '舊版 App 不帶清單也能存');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 6, '沒帶就不動');

-- 整份取代
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), p_look_invites => array['%s', '%s', '%s', '%s', '%s']::uuid[])$$,
  :'c1', :'c1', :'b', :'m', :'s', :'k', :'r'), '整份取代清單');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 5, '拿掉 C');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), p_look_invites => '{}')$$, :'c1', :'c1'), '清空');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 0, '空陣列清掉全部');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), p_look_invites => array['%s', '%s', '%s', '%s', '%s']::uuid[])$$,
  :'c1', :'c1', :'b', :'m', :'s', :'k', :'r'), '再勾回來');

-- 草稿階段：被請的人讀不到
select tests.logout();
select tests.login_as(:'b');
select is((select count(*)::int from public.cook_look_invites), 0, '還沒通知時，被請的人讀不到');
select tests.logout();

-- 權限：不能直接寫
select tests.login_as(:'a');
select throws_ok(format($$insert into public.cook_look_invites (cook_id, invitee_id) values ('%s', '%s')$$, :'c1', :'b'), '42501', null, '不能直接新增');
select throws_ok(format($$update public.cook_look_invites set notified_at = now() where cook_id = '%s'$$, :'c1'), '42501', null, '不能直接改');
select throws_ok(format($$delete from public.cook_look_invites where cook_id = '%s'$$, :'c1'), '42501', null, '不能直接刪');
select tests.logout();

---------------------------------------------------------------------------
-- 發佈
---------------------------------------------------------------------------
-- 草稿放著的時候：K 封鎖了 A（好友列還在）、R 解除好友
insert into public.blocks (user_id, blocked_user_id) values (:'k', :'a');
delete from public.friendships where user_low_id = least(:'a'::uuid, :'r'::uuid) and user_high_id = greatest(:'a'::uuid, :'r'::uuid);

select tests.login_as(:'a');
select lives_ok(format($$select public.publish_cook('%s')$$, :'c1'), '發佈照常成功');
select tests.logout();

select is((select array_agg(user_id order by user_id) from public.notifications where type = 'look_invite'),
  array[:'b'::uuid], '只有 B 收到（不收、關掉整類、封鎖、不是好友都不送）');
select is((select actor_ids from public.notifications where type = 'look_invite'), array[:'a'::uuid], '動作的人是作者');
select is((select post_id from public.notifications where type = 'look_invite'), :'c1'::uuid, '指到那一筆紀錄');
select is((select array_agg(invitee_id order by invitee_id) from public.cook_look_invites where cook_id = :'c1' and notified_at is not null),
  array[:'b'::uuid], '只有送出的記 notified_at');

select tests.login_as(:'a');
select lives_ok(format($$select public.publish_cook('%s')$$, :'c1'), '重送發佈');
select tests.logout();
select is((select count(*)::int from public.notifications where type = 'look_invite'), 1, '重送不重複通知');

select tests.login_as(:'a');
select throws_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), p_look_invites => array['%s']::uuid[])$$, :'c1', :'c1', :'c'),
  '23514', 'cook_not_draft', '發佈後不能再請');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 5, '作者讀得到整份');
select tests.logout();

---------------------------------------------------------------------------
-- 誰讀得到
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select array_agg(invitee_id) from public.cook_look_invites), array[:'b'::uuid], '被請的人只讀得到自己那一列（看不到還請了誰）');
select is((select (cook ->> 'invited_me')::boolean from public.feed_page() where post_id = :'c1'), true, '動態標「請你來看」');
select is((select post_title from public.my_notifications() where type = 'look_invite'), '紅燒肉', '通知帶菜名');
select tests.logout();

select tests.login_as(:'c');
select is((select count(*)::int from public.cook_look_invites), 0, '沒被請的好友讀不到');
select is((select (cook ->> 'invited_me')::boolean from public.feed_page() where post_id = :'c1'), false, '沒被請的好友沒有標示');
select tests.logout();
select tests.login_as(:'m');
select is((select count(*)::int from public.cook_look_invites), 0, '沒送出的人讀不到');
select is((select (cook ->> 'invited_me')::boolean from public.feed_page() where post_id = :'c1'), false, '沒送出的人沒有標示');
select tests.logout();
select tests.login_as(:'d');
select is((select count(*)::int from public.cook_look_invites), 0, '不是好友讀不到');
select tests.logout();

---------------------------------------------------------------------------
-- 只有自己看：清空
---------------------------------------------------------------------------
select tests.login_as(:'a');
select lives_ok(format($$select public.save_cook('%s', null, '{"title": "私房菜"}', null, null, null, array['%s']::uuid[])$$, :'c2', :'b'), '另一份草稿');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"visibility": "private"}')$$, :'c2', :'c2'), '改成只有自己');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c2'), 0, '清掉已經勾的');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), p_look_invites => array['%s']::uuid[])$$, :'c2', :'c2', :'b'), '只有自己時帶清單也能存');
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c2'), 0, '只有自己時一律清空');
select tests.logout();

---------------------------------------------------------------------------
-- 跟我有關的先：請我來看的往前排
---------------------------------------------------------------------------
-- C 發一筆（比 A 的 c1 新，但和 B 無關）；B 選「跟我有關的先」時，同一天裡 c1 排前面
insert into public.versions (id, user_id, venue_user_id) values (:'c3', :'c', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
  values (private.uuid_v7(), :'c', :'c3', '蘿蔔糕', current_date, 'published', 'friends', now() + interval '1 second');
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(:'b'::uuid, :'c'::uuid), greatest(:'b'::uuid, :'c'::uuid), 'accepted', :'b', 'invite', now());

select tests.login_as(:'b');
select is((select array_agg(cook ->> 'title') from public.feed_page() where kind = 'cook'), array['蘿蔔糕', '紅燒肉'], '照時間：新的在前');
select lives_ok($$update public.user_settings set feed_order = 'related' where user_id = auth.uid()$$, '改成跟我有關的先');
select is((select array_agg(cook ->> 'title') from public.feed_page() where kind = 'cook'), array['紅燒肉', '蘿蔔糕'], '請我來看的往前排');
select tests.logout();

---------------------------------------------------------------------------
-- 面板裡跟這道菜有關的朋友
---------------------------------------------------------------------------
-- A 的想做：從 B 分享的想做收進來；C 也從 B 那則收進來、也分享了
select private.uuid_v7() as wb \gset
select private.uuid_v7() as wc \gset
select private.uuid_v7() as wa \gset
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'wb', :'b', '滷肉', true);
insert into public.wishes (id, user_id, title, shared_to_feed, source_wish_id) values (:'wc', :'c', '滷肉', true, :'wb');
insert into public.wishes (id, user_id, title, source_wish_id) values (:'wa', :'a', '滷肉', :'wb');

select tests.login_as(:'a');
select is((select array_agg(friend_id::text || ':' || reason order by reason) from public.look_invite_suggestions(:'wa')),
  array[:'c' || ':also', :'b' || ':source'], '推薦的朋友與同一則也想做的朋友');
select tests.logout();
select tests.login_as(:'b');
select is((select count(*)::int from public.look_invite_suggestions(:'wa')), 0, '不是自己的想做什麼都不回');
select tests.logout();

---------------------------------------------------------------------------
-- 紀錄刪掉時一起刪
---------------------------------------------------------------------------
delete from public.cooks where id = :'c1';
select is((select count(*)::int from public.cook_look_invites where cook_id = :'c1'), 0, '紀錄刪掉，邀請一起刪');

select * from finish();
rollback;
