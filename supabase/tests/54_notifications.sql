-- 2-07 通知中心：建立規則（關掉的類別、封鎖、自己）、想做與接著做的通知、合併、my_notifications 的過濾、已讀
-- A 起頭；好友 A–B、A–C（B、C 互相不認識）；D 誰都不認識。
begin;
create function tests.row_count(p_sql text)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  execute p_sql;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
grant execute on function tests.row_count(text) to authenticated;

select plan(42);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as ca2 \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as cc \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as m1 \gset
select private.uuid_v7() as m2 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'ca2', :'a', :'va', 'A的私房菜', '2026-11-21', 'published', 'private', now() - interval '2 days');

---------------------------------------------------------------------------
-- 想做
---------------------------------------------------------------------------
-- 沒分享的想做不通知
insert into public.wishes (id, user_id, title, source_cook_id, shared_to_feed) values (:'w1', :'b', '紅燒肉', :'ca', false);
select is((select count(*)::int from public.notifications where type = 'wish_your_cook'), 0, '沒分享的想做不通知');
-- 分享出去才通知，通知那筆紀錄的作者
update public.wishes set shared_to_feed = true where id = :'w1';
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'wish_your_cook' and post_id = :'ca' and actor_ids = array[:'b'::uuid]), 1, '分享的想做通知紀錄的作者');
-- 取消再分享不再通知
update public.wishes set shared_to_feed = false where id = :'w1';
update public.wishes set shared_to_feed = true where id = :'w1';
select is((select count(*)::int from public.notifications where type = 'wish_your_cook'), 1, '取消再分享不重複通知');
-- 沒有來源紀錄的想做不通知
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w2', :'c', '薑母鴨', true);
select is((select count(*)::int from public.notifications where type = 'wish_your_cook'), 1, '沒有來源的想做不通知');

---------------------------------------------------------------------------
-- 接著做
---------------------------------------------------------------------------
-- B 接著做 A 的紀錄（第一筆）：A 收到 continued_your_cook
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility) values
  (:'cb', :'b', :'vb', 'B的紅燒肉', '2026-11-25', 'draft', 'friends');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cb', 'continue', :'ca');
select is((select count(*)::int from public.notifications where type = 'continued_your_cook'), 0, '草稿不通知');
update public.cooks set status = 'published', published_at = now() where id = :'cb';
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'continued_your_cook' and post_id = :'ca' and actor_ids = array[:'b'::uuid]), 1, '發佈時通知被接著做的作者');
select is((select count(*)::int from public.notifications where user_id = :'b' and type = 'continued_your_cook'), 0, '自己不通知自己');

-- C 接著做，但發佈成私人：A 看不到，不通知
insert into public.versions (id, user_id, venue_user_id) values (:'vc', :'c', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility) values
  (:'cc', :'c', :'vc', 'C的紅燒肉', '2026-11-26', 'draft', 'private');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cc', 'continue', :'ca');
update public.cooks set status = 'published', published_at = now() where id = :'cc';
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'continued_your_cook'), 1, '私人的紀錄不通知');

-- adopt：接在已有的版本後面，收下的來源作者收到 adopted_your_cook
select private.uuid_v7() as cb2 \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility) values
  (:'cb2', :'b', :'vb', 'B又做', '2026-11-27', 'draft', 'friends');
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cb2', 'adopt', :'ca');
update public.cooks set status = 'published', published_at = now() where id = :'cb2';
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'adopted_your_cook' and post_id = :'ca'), 1, '收下通知來源的作者');

delete from public.notifications;

---------------------------------------------------------------------------
-- 共同規則：關掉的類別、封鎖
---------------------------------------------------------------------------
update public.user_settings set notify = '{"schemaVersion": 1, "comment": false}' where user_id = :'a';
select tests.login_as(:'b');
select public.add_comment(:'m1', :'ca', '好吃');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a'), 0, '關掉留言通知就不建立');
update public.user_settings set notify = '{"schemaVersion": 1}' where user_id = :'a';

-- 沒關的其他類別照常
select tests.login_as(:'b');
select public.add_comment(:'m2', :'ca', '再留一則');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment'), 1, '沒關的類別照常通知');
select is((select item_count from public.notifications where user_id = :'a' and type = 'comment'), 1, '關掉期間的留言沒有補通知');

-- 封鎖：A 封鎖 C 之後，C 的任何通知都不建立
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'c');
-- 測試在同一個交易裡 now() 不會動，所以把新通知的時間往後挪
insert into public.notifications (user_id, type, actor_ids, updated_at) values (:'a', 'friend_request', array[:'c']::uuid[], now() + interval '1 minute');
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'friend_request'), 0, '被封鎖的人的通知不建立');
-- 自己通知自己
insert into public.notifications (user_id, type, actor_ids) values (:'a', 'friend_request', array[:'a']::uuid[]);
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'friend_request'), 0, '自己不通知自己');
delete from public.blocks;

-- 合併規則（沿用 2-06）：還沒讀、時間內併成一則
select tests.login_as(:'c');
select private.uuid_v7() as m3 \gset
select public.add_comment(:'m3', :'ca', '我也留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment'), 1, '同一則動態的留言合併');
select is((select actor_count from public.notifications where user_id = :'a' and type = 'comment'), 2, '合併了兩位');

---------------------------------------------------------------------------
-- my_notifications
---------------------------------------------------------------------------
insert into public.notifications (user_id, type, actor_ids) values (:'a', 'friend_request', array[:'d']::uuid[]);
select tests.login_as(:'a');
select is((select count(*)::int from public.my_notifications()), 2, '列出自己的通知');
select is((select post_title from public.my_notifications() where type = 'comment'), 'A的紅燒肉', '帶動態的標題');
select is((select cardinality(actor_names) from public.my_notifications() where type = 'comment'), 2, '看得到身分的人都列出');
select is((select actor_names from public.my_notifications() where type = 'friend_request'), '{}'::text[], '不認識的人不給名字');
select is((select actor_count from public.my_notifications() where type = 'comment'), 2, '人數照合併的結果');
select is((select count(*)::int from public.my_notifications(now() - interval '1 hour', null, 10)), 0, '游標之後沒有更舊的');
select is((select count(*)::int from public.my_notifications(null, null, 1)), 1, '一頁的筆數可以限制');
select ok(public.has_unread_notifications(), '有未讀');
select tests.logout();

-- 動態被刪或變成看不到：通知不顯示
update public.cooks set visibility = 'private' where id = :'ca';
select tests.login_as(:'a');
select is((select count(*)::int from public.my_notifications() where type = 'comment'), 1, '自己的私人紀錄通知還在');
select tests.logout();
update public.cooks set visibility = 'friends' where id = :'ca';

-- 朋友看不到的動態：把通知塞給 D，D 看不到那則動態
insert into public.notifications (user_id, type, actor_ids, post_id) values (:'d', 'comment', array[:'b']::uuid[], :'ca');
select tests.login_as(:'d');
select is((select count(*)::int from public.my_notifications()), 0, '看不到的動態的通知不顯示');
select ok(not public.has_unread_notifications(), '看不到的通知不亮圓點');
select tests.logout();

-- 封鎖：A 封鎖 B 之後，B 的留言通知不顯示
insert into public.blocks (user_id, blocked_user_id) values (:'a', :'b');
select tests.login_as(:'a');
select is((select actor_names from public.my_notifications() where type = 'comment'), array[(select display_name from public.user_identities where user_id = :'c')], '被封鎖的人不列名');
select tests.logout();
delete from public.blocks;

---------------------------------------------------------------------------
-- 已讀與權限
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count(*)::int from public.notifications where user_id <> auth.uid()), 0, 'B 讀不到別人的通知');
select is(tests.row_count(format($$update public.notifications set read_at = now() where user_id = '%s'$$, :'a')), 0, '標不到別人的通知');
select public.mark_notifications_read();
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and read_at is null), 2, 'B 標已讀不影響 A 的通知');

select tests.login_as(:'a');
select throws_ok('update public.notifications set actor_count = 9', '42501', null, '通知只能改已讀');
select public.mark_notifications_read(array[(select id from public.notifications where user_id = :'a' and type = 'friend_request')]);
select is((select count(*)::int from public.notifications where user_id = :'a' and read_at is null), 1, '可以只標指定的幾則');
select ok(public.has_unread_notifications(), '還有一則沒讀');
select public.mark_notifications_read();
select ok(not public.has_unread_notifications(), '全部標已讀後沒有圓點');
select tests.logout();

-- 進通知頁：紅點消失，每則的已讀狀態不變；之後有新的才再亮
insert into public.notifications (user_id, type, actor_ids) values (:'a', 'friend_request', array[:'d']::uuid[]);
select tests.login_as(:'a');
select ok(public.has_unread_notifications(), '新通知亮圓點');
select public.mark_notifications_seen();
select ok(not public.has_unread_notifications(), '進通知頁後圓點消失');
select is((select count(*)::int from public.notifications where user_id = :'a' and read_at is null), 1, '通知本身仍是未讀');
select tests.logout();
-- 測試在同一個交易裡 now() 不會動，所以把新通知的時間往後挪
insert into public.notifications (user_id, type, actor_ids, updated_at) values (:'a', 'friend_request', array[:'c']::uuid[], now() + interval '1 minute');
select tests.login_as(:'a');
select ok(public.has_unread_notifications(), '看過之後的新通知再亮圓點');
select throws_ok('update public.user_settings set notifications_seen_at = null', '42501', null, '不能直接改最後看的時間');
select public.mark_notifications_read();
select is(tests.row_count('delete from public.notifications'), 4, '可以刪自己的通知');
select tests.logout();

-- 合併：已讀之後再留言另開一則
select tests.login_as(:'b');
select private.uuid_v7() as m4 \gset
select public.add_comment(:'m4', :'ca', '又一則');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment' and read_at is null), 1, '刪掉之後新的留言另開一則');

select * from finish();
rollback;
