-- 2-106 新動態紅點：feed_status 判斷有沒有還沒看到的朋友動態、mark_feed_seen 記看到哪裡。
-- A 是看的人；好友 A–B、A–C（C 設了不看動態）、A–E（E 和 A 之間有封鎖）；D 不認識。
-- 測試在同一個交易裡，now() 不變：起點之後的動態把 published_at 設成未來
begin;
select plan(25);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'a'::uuid, f::uuid), greatest(:'a'::uuid, f::uuid), 'accepted', :'a', 'invite', now()
from unnest(array[:'b', :'c', :'e']) f;
insert into public.friend_preferences (user_id, friend_id, mute_feed) values (:'a', :'c', true);
insert into public.blocks (user_id, blocked_user_id) values (:'e', :'a');

-- 造一筆已發佈的紀錄（p_after＝起點之後多久發佈）
create function pg_temp.publish(p_user uuid, p_after interval, p_visibility text default 'friends', p_id uuid default private.uuid_v7())
returns uuid language plpgsql as $$
declare v_ver uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (p_id, p_user, v_ver, '菜', current_date, p_visibility, 'published', now() + p_after);
  return p_id;
end;
$$;
-- 以某人的身分看狀態、記看到哪裡；呼叫完回到超級使用者好改資料
create function pg_temp.status(p_user uuid)
returns table (latest uuid, has_new boolean, seen_at timestamptz, seen_id uuid) language plpgsql as $$
begin
  perform tests.login_as(p_user);
  return query select s.latest_post_id, s.has_new, s.seen_published_at, s.seen_post_id from public.feed_status() s;
  perform tests.logout();
end;
$$;
create function pg_temp.has_new(p_user uuid) returns boolean language sql as $$ select has_new from pg_temp.status(p_user) $$;
create function pg_temp.mark(p_user uuid, p_post uuid default null) returns void language plpgsql as $$
begin
  perform tests.login_as(p_user);
  perform public.mark_feed_seen(p_post);
  perform tests.logout();
end;
$$;
create function pg_temp.seen_id(p_user uuid) returns uuid language sql as
  $$ select feed_seen_post_id from public.user_settings where user_id = p_user $$;

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.feed_status()$$, '42501', null, '匿名不能讀');
select throws_ok($$select public.mark_feed_seen()$$, '42501', null, '匿名不能記');
reset role;
select tests.login_as(:'a');
select throws_ok($$update public.user_settings set feed_seen_at = null$$, '42501', null, 'App 不能直接改看到哪裡');
select throws_ok($$select * from private.feed_candidates(auth.uid())$$, '42501', null, '候選函式不給 App 呼叫');
select tests.logout();

---------------------------------------------------------------------------
-- 起點
---------------------------------------------------------------------------
select is(pg_temp.has_new(:'a'), false, '還沒記過：不亮');
select pg_temp.publish(:'b', interval '-1 day') as b_before \gset
select is(pg_temp.has_new(:'a'), false, '還沒記過、有朋友動態：也不亮');

-- 第一次畫出動態：只記起點（就算帶了貼文 ID）
select pg_temp.mark(:'a', :'b_before');
select results_eq(
  format('select has_new, seen_at from pg_temp.status(%L)', :'a'),
  $$ values (false, now()) $$,
  '第一次只記起點＝現在，之前的都算看過'
);

---------------------------------------------------------------------------
-- 不算新的
---------------------------------------------------------------------------
select pg_temp.publish(:'a', interval '1 minute') as a_own \gset
select pg_temp.publish(:'b', interval '2 minutes', 'private') as b_private \gset
select pg_temp.publish(:'c', interval '3 minutes') as c_muted \gset
select pg_temp.publish(:'d', interval '4 minutes') as d_stranger \gset
select pg_temp.publish(:'e', interval '5 minutes') as e_blocked \gset
select pg_temp.publish(:'b', interval '6 minutes') as b_deleted \gset
update public.cooks set deleted_at = now() where id = :'b_deleted';
-- 按過「不認識」的人的歡迎卡片（邀請者是好友 B）
insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
  values (:'d', 'member_joined', :'d', :'b', 'friends', now() + interval '7 minutes');
insert into public.friend_suggestion_dismissals (user_id, dismissed_user_id) values (:'a', :'d');

select is(pg_temp.has_new(:'a'), false, '自己的、只有自己看的、不看動態、不是好友、封鎖、刪除、按過不認識：都不亮');
select is((select latest from pg_temp.status(:'a')), :'a_own'::uuid, '最新一則含自己的（「有新的分享」用），看不到的不算');

select pg_temp.mark(:'a', x) from unnest(array[:'a_own', :'b_private', :'c_muted', :'d_stranger', :'e_blocked', :'b_deleted', :'d']::uuid[]) x;
select is(pg_temp.seen_id(:'a'), 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid, '自己的和看不到的貼文不能標');

delete from public.friend_suggestion_dismissals where user_id = :'a';
select is(pg_temp.has_new(:'a'), true, '沒按過不認識的歡迎卡片算新的');
select pg_temp.mark(:'a', :'d');
select is(pg_temp.has_new(:'a'), false, '看到歡迎卡片就熄');

---------------------------------------------------------------------------
-- 新的、只能往前、同一時間的兩則
---------------------------------------------------------------------------
select pg_temp.publish(:'b', interval '1 hour', 'friends', '01900000-0000-7000-8000-000000000001') as b1 \gset
select pg_temp.publish(:'b', interval '1 hour', 'friends', '01900000-0000-7000-8000-000000000002') as b2 \gset
select is(pg_temp.has_new(:'a'), true, '朋友的新紀錄：亮');
select pg_temp.mark(:'a', :'b1');
select is(pg_temp.seen_id(:'a'), :'b1'::uuid, '標記看到的那一則');
select is(pg_temp.has_new(:'a'), true, '同一時間、編號比較大的那一則還沒看到：還是亮');
select pg_temp.mark(:'a', :'b2');
select is(pg_temp.has_new(:'a'), false, '看到最新的：熄');
select pg_temp.mark(:'a', :'b1');
select pg_temp.mark(:'a', :'b_before');
select is(pg_temp.seen_id(:'a'), :'b2'::uuid, '不能往回');
select pg_temp.mark(:'a');
select is(pg_temp.seen_id(:'a'), :'b2'::uuid, '不帶 ID 不會重設起點');
select is(pg_temp.seen_id(:'b'), null::uuid, '只記自己的');

-- 看過之後那一則刪掉：位置還在，不會又亮
update public.cooks set deleted_at = now() where id = :'b2';
select is(pg_temp.has_new(:'a'), false, '看過的刪掉後不會因為舊的又亮');

---------------------------------------------------------------------------
-- 想做、一則朋友動態都沒有的起點
---------------------------------------------------------------------------
select private.uuid_v7() as w_b \gset
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w_b', :'b', 'B想做', false);
select is(pg_temp.has_new(:'a'), false, '沒分享的想做不算');
update public.wishes set shared_to_feed = true where id = :'w_b';
update public.posts set published_at = now() + interval '2 hours' where id = :'w_b';
select is(pg_temp.has_new(:'a'), true, '分享出來的想做算新的');

-- D 沒有朋友：起點記下來後，之後成為好友的第一則要亮
select pg_temp.mark(:'d');
select is(pg_temp.has_new(:'d'), false, '一則朋友動態都沒有：記起點、不亮');
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(:'d'::uuid, :'b'::uuid), greatest(:'d'::uuid, :'b'::uuid), 'accepted', :'d', 'invite', now());
select is(pg_temp.has_new(:'d'), true, '之後的第一則會亮');

---------------------------------------------------------------------------
-- 和 feed_page 同一個範圍
---------------------------------------------------------------------------
select tests.login_as(:'a');
select is(
  (select latest_post_id from public.feed_status()),
  (select post_id from public.feed_page(null, null, 50) order by published_at desc, post_id desc limit 1),
  '最新一則和 feed_page 一致'
);
select tests.logout();

select * from finish();
rollback;
