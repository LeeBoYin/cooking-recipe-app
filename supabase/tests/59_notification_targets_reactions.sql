-- 2-20 通知點了去對的地方與反應通知：target_cook_id、reaction 通知、post_card
-- A 起頭；好友 A–B、A–C、A–E（B、C、E 互相不認識）；D 誰都不認識。
begin;
select plan(38);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'e'::uuid), greatest(:'a'::uuid, :'e'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as ca2 \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as cb2 \gset
select private.uuid_v7() as w1 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'ca2', :'a', :'va', 'A的私房菜', '2026-11-21', 'published', 'private', now() - interval '2 days');
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w1', :'a', '薑母鴨', true);
-- 歡迎卡片：作者 B、邀請者 A
select private.create_welcome_post(:'b', :'a');
delete from public.notifications;

---------------------------------------------------------------------------
-- 接著做、也做了：通知帶朋友新做的那一筆
---------------------------------------------------------------------------
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility) values
  (:'cb', :'b', :'vb', 'B的紅燒肉', '2026-11-25', 'draft', 'friends'),
  (:'cb2', :'b', :'vb', 'B又做', '2026-11-27', 'draft', 'friends');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cb', 'continue', :'ca'), (:'cb2', 'adopt', :'ca');
update public.cooks set status = 'published', published_at = now() where id in (:'cb', :'cb2');
select is((select target_cook_id from public.notifications where user_id = :'a' and type = 'continued_your_cook'), :'cb'::uuid, '接著做：target_cook_id 是朋友新做的那一筆');
select is((select post_id from public.notifications where user_id = :'a' and type = 'continued_your_cook'), :'ca'::uuid, '接著做：post_id 仍是自己被接著做的那一筆');
select is((select target_cook_id from public.notifications where user_id = :'a' and type = 'adopted_your_cook'), :'cb2'::uuid, '也做了：target_cook_id 是朋友新做的那一筆');

select tests.login_as(:'a');
select is((select target_cook_id from public.my_notifications() where type = 'continued_your_cook'), :'cb'::uuid, 'my_notifications 給 target_cook_id');
select tests.logout();

-- 舊的通知沒有 target_cook_id：照樣讀得到
insert into public.notifications (user_id, type, actor_ids, post_id) values (:'a', 'wish_your_cook', array[:'e']::uuid[], :'ca');
select tests.login_as(:'a');
select is((select target_cook_id from public.my_notifications() where type = 'wish_your_cook'), null, '舊通知的 target_cook_id 是空的');
select tests.logout();

-- 朋友新做的那一筆改成只有自己：通知不再列、也不推
update public.cooks set visibility = 'private' where id = :'cb';
select tests.login_as(:'a');
select is((select count(*)::int from public.my_notifications() where type = 'continued_your_cook'), 0, '目標紀錄看不到時通知不列');
select tests.logout();
update public.cooks set visibility = 'friends' where id = :'cb';
delete from public.notifications;

---------------------------------------------------------------------------
-- reaction 通知：建立與合併
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is(public.toggle_reaction(:'ca', 'yummy'), true, 'B 按反應');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction' and post_id = :'ca' and actor_ids = array[:'b'::uuid]), 1, '紀錄的作者收到反應通知');
select is((select target_cook_id from public.notifications where type = 'reaction'), null, '反應通知沒有 target_cook_id');

select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '同一則短時間內合併成一則');
select is((select actor_count from public.notifications where user_id = :'a' and type = 'reaction'), 2, '合併後有兩位');
select is((select actor_ids[1] from public.notifications where user_id = :'a' and type = 'reaction'), :'c'::uuid, '最近的在前');

-- 同一個人取消再按、按別種：不重複通知、不增加人數
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select public.toggle_reaction(:'ca', 'yummy');
select public.toggle_reaction(:'ca', 'love');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '取消再按、按別種不另外通知');
select is((select item_count from public.notifications where user_id = :'a' and type = 'reaction'), 2, '也不累計次數');
-- 已讀之後同一個人再按，也不再通知
update public.notifications set read_at = now() where user_id = :'a' and type = 'reaction';
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'hug');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '已讀之後同一個人再按不再通知');

-- 自己按自己的：不通知
select tests.login_as(:'a');
select public.toggle_reaction(:'ca', 'yummy');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '自己按自己的不通知');

-- 看得到的才通知：通知中心列得出來，帶暱稱與菜名
select tests.login_as(:'a');
select is((select post_title from public.my_notifications() where type = 'reaction'), 'A的紅燒肉', '通知中心帶菜名');
select is((select post_kind from public.my_notifications() where type = 'reaction'), 'cook', '通知中心帶動態種類');
select tests.logout();

---------------------------------------------------------------------------
-- reaction 通知：關掉、封鎖、看不到
---------------------------------------------------------------------------
delete from public.notifications;
update public.user_settings set notify = '{"schemaVersion": 1, "reaction": false}' where user_id = :'a';
select tests.login_as(:'e');
select public.toggle_reaction(:'ca', 'yummy');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a'), 0, '關掉反應通知就不建立');
-- 關掉期間按的不記下：打開之後同一個人再按別種，仍會通知一次
update public.user_settings set notify = '{"schemaVersion": 1}' where user_id = :'a';
select tests.login_as(:'e');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '打開之後再按會通知');
-- 封鎖：被封鎖的人按不了、也不通知
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'e');
select tests.login_as(:'e');
select throws_ok(format($$select public.toggle_reaction('%s', 'cool')$$, :'ca'), 'P0002', 'post_not_found', '被封鎖的人看不到動態，按不了');
select tests.logout();
delete from public.blocks;

-- 私人的紀錄：別人看不到、按不了
select tests.login_as(:'b');
select throws_ok(format($$select public.toggle_reaction('%s', 'yummy')$$, :'ca2'), 'P0002', 'post_not_found', '看不到的動態按不了，也就不通知');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and post_id = :'ca2'), 0, '看不到的動態不建立通知');

-- 通知建立後作者封鎖了按的人：通知中心不列
delete from public.reaction_notices;
delete from public.notifications;
delete from public.reactions;
select tests.login_as(:'e');
select public.toggle_reaction(:'ca', 'wow');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '（先確認通知建立了）');
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'e');
select tests.login_as(:'a');
select is((select count(*)::int from public.my_notifications() where type = 'reaction'), 0, '動作的人全是被封鎖的就不列');
select tests.logout();
delete from public.blocks;

---------------------------------------------------------------------------
-- 分享的想做、歡迎卡片的反應通知
---------------------------------------------------------------------------
delete from public.notifications;
select tests.login_as(:'b');
select public.toggle_reaction(:'w1', 'drooling');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction' and post_id = :'w1'), 1, '分享的想做的作者收到反應通知');
select tests.login_as(:'a');
select is((select post_kind from public.my_notifications() where type = 'reaction'), 'wish', '想做的反應通知帶 wish');
select is((select post_title from public.my_notifications() where type = 'reaction'), '薑母鴨', '想做的反應通知帶菜名');
select public.toggle_reaction(:'b', 'hug');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'b' and type = 'reaction' and post_id = :'b'), 1, '歡迎卡片的作者收到反應通知');
select tests.login_as(:'b');
select is((select post_kind from public.my_notifications() where type = 'reaction'), 'member_joined', '歡迎卡片的反應通知帶 member_joined');
select is((select post_title from public.my_notifications() where type = 'reaction'), null, '歡迎卡片沒有菜名');
select tests.logout();

---------------------------------------------------------------------------
-- post_card：單一動態頁
---------------------------------------------------------------------------
update public.wishes set shared_to_feed = true where id = :'w1';
select tests.login_as(:'b');
select is((select (wish ->> 'title') from public.post_card(:'w1')), '薑母鴨', 'post_card：朋友看得到分享的想做');
select is((select kind from public.post_card(:'b')), 'member_joined', 'post_card：自己的歡迎卡片');
select is((select (member_joined ->> 'relation') from public.post_card(:'b')), 'self', 'post_card：歡迎卡片的關係');
select is((select count(*)::int from public.post_card(:'ca')), 0, 'post_card：紀錄走原本的紀錄頁，這裡回零列');
select is((select count(*)::int from public.post_card(private.uuid_v7())), 0, 'post_card：不存在回零列');
select tests.logout();
select tests.login_as(:'d');
select is((select count(*)::int from public.post_card(:'w1')) + (select count(*)::int from public.post_card(:'b')), 0, 'post_card：陌生人看不到想做與歡迎卡片');
select tests.logout();
update public.wishes set shared_to_feed = false where id = :'w1';
select tests.login_as(:'b');
select is((select count(*)::int from public.post_card(:'w1')), 0, 'post_card：不分享了就看不到');
select tests.logout();

select * from finish();
rollback;
