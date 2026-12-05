-- 通知中心的反應通知：my_notifications 多回傳 reaction_kinds（通知裡那幾位按了哪些種反應）
-- A 起頭；好友 A–B、A–C、A–E。
begin;
select plan(11);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('e@zhusha.test') as e \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'e'::uuid), greatest(:'a'::uuid, :'e'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now());
delete from public.notifications;

---------------------------------------------------------------------------
-- 一個人按一種、再多按幾種
---------------------------------------------------------------------------
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['yummy'], '按一種：通知帶那一種');
select tests.logout();

select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['fire', 'yummy'], '之後多按的也算進來（通知本身不會再更新）');
select is((select count(*)::int from public.my_notifications() where type = 'reaction'), 1, '仍然是同一則通知');
select tests.logout();

---------------------------------------------------------------------------
-- 合併了別人：聯集
---------------------------------------------------------------------------
select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'love');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['fire', 'love', 'yummy'], '合併了兩位：兩位按的種類取聯集');
select tests.logout();

---------------------------------------------------------------------------
-- 取消：只算現在還在的
---------------------------------------------------------------------------
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['love'], 'B 取消之後只剩 C 的');
select tests.logout();

select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'love');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), '{}'::text[], '全部取消：回空陣列（不是 null），畫面退回只寫「按了反應」');
select tests.logout();

---------------------------------------------------------------------------
-- 只算通知裡的人：沒被通知的人（關掉通知期間按的）不算
---------------------------------------------------------------------------
delete from public.notifications;
delete from public.reactions;
delete from public.reaction_notices;
update public.user_settings set notify = '{"schemaVersion": 1, "reaction": false}' where user_id = :'a';
select tests.login_as(:'e');
select public.toggle_reaction(:'ca', 'wow');
select tests.logout();
update public.user_settings set notify = '{"schemaVersion": 1}' where user_id = :'a';
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'cheers');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['cheers'], '不在通知裡的人（E）按的不算');
select tests.logout();

---------------------------------------------------------------------------
-- 封鎖：被封鎖的人按的不顯示
---------------------------------------------------------------------------
select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'hug');
select tests.logout();
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['cheers', 'hug'], '封鎖前：B、C 的都在');
select tests.logout();
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'c');
select tests.login_as(:'a');
select is((select reaction_kinds from public.my_notifications() where type = 'reaction'), array['cheers'], '封鎖 C 之後不顯示 C 按的');
select tests.logout();

---------------------------------------------------------------------------
-- 別人讀不到
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count(*)::int from public.my_notifications() where type = 'reaction'), 0, '別人的通知不會出現在自己的清單');
select tests.logout();
select tests.login_as(:'e');
select is((select count(*)::int from public.my_notifications()), 0, '沒收到通知的人讀不到任何東西');
select tests.logout();

select * from finish();
rollback;
