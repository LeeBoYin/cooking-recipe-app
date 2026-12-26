-- 朋友第一次分享的通知（02 K）。A 是作者；B 好友；M 不看 A 的動態；S 關掉這一類；I 被請來看；D 不是好友
begin;
select plan(14);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('s@zhusha.test') as s \gset
select tests.create_user('i@zhusha.test') as i \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'a'::uuid, u), greatest(:'a'::uuid, u), 'accepted', :'a', 'invite', now()
  from unnest(array[:'b', :'m', :'s', :'i']::uuid[]) u;
insert into public.friend_preferences (user_id, friend_id, mute_feed) values (:'m', :'a', true);
update public.user_settings set notify = notify || '{"first_share": false}' where user_id = :'s';

-- 照 publish_cook 的順序：先建草稿，再改成已發佈
create function pg_temp.draft(p_user uuid, p_visibility text default 'friends') returns uuid language plpgsql as $$
declare v_ver uuid := private.uuid_v7(); v_id uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility)
    values (v_id, p_user, v_ver, '菜', current_date, p_visibility);
  return v_id;
end;
$$;
create function pg_temp.publish(p_cook uuid) returns void language sql as
$$ update public.cooks set status = 'published', published_at = now() where id = p_cook $$;
create function pg_temp.got(p_cook uuid) returns uuid[] language sql as
$$ select coalesce(array_agg(user_id order by user_id), '{}') from public.notifications where type = 'first_share' and post_id = p_cook $$;
create function pg_temp.sorted(p uuid[]) returns uuid[] language sql as
$$ select array_agg(u order by u) from unnest(p) u $$;

-- 第一篇只有自己看：不通知；改成好友看得到才通知
select pg_temp.draft(:'a', 'private') as c1 \gset
select pg_temp.publish(:'c1');
select is(pg_temp.got(:'c1'), '{}'::uuid[], '只有自己看的不通知');
insert into public.cook_look_invites (cook_id, invitee_id) values (:'c1', :'i');
update public.cooks set visibility = 'friends' where id = :'c1';
select is(pg_temp.got(:'c1'), pg_temp.sorted(array[:'b', :'i']::uuid[]), '改成好友看得到才通知；不看動態、關掉、不是好友的沒有');
select is((select actor_ids from public.notifications where type = 'first_share' and user_id = :'b'), array[:'a'::uuid], '動作的人是作者');

-- 只通知一次
select pg_temp.draft(:'a') as c2 \gset
select pg_temp.publish(:'c2');
select is(pg_temp.got(:'c2'), '{}'::uuid[], '第二篇不通知');
update public.cooks set visibility = 'private' where id = :'c1';
update public.cooks set visibility = 'friends' where id = :'c1';
select is((select count(*)::int from public.notifications where type = 'first_share'), 2, '改來改去不重發');
delete from public.cooks where id = :'c1';
select pg_temp.draft(:'a') as c3 \gset
select pg_temp.publish(:'c3');
select is((select count(*)::int from public.notifications where type = 'first_share'), 0, '第一篇刪掉，通知一起刪、之後也不重發');

-- 請來看：只收「請你來看」
select pg_temp.draft(:'b') as b1 \gset
insert into public.cook_look_invites (cook_id, invitee_id) values (:'b1', :'a');
select pg_temp.publish(:'b1');
select is(pg_temp.got(:'b1'), array[:'a'::uuid], '請來看之前先有第一次分享');
select private.send_look_invites(:'b1');
select is(pg_temp.got(:'b1'), '{}'::uuid[], '被請的人拿掉第一次分享');
select is((select count(*)::int from public.notifications where type = 'look_invite' and post_id = :'b1'), 1, '只留請你來看');

-- 提醒卡片不算「朋友回應」
delete from public.notifications;
select pg_temp.draft(:'s') as s1 \gset
select pg_temp.publish(:'s1');
select is(pg_temp.got(:'s1'), array[:'a'::uuid], 'S 的第一次分享通知 A');
select is(private.last_friend_activity(:'a'), null, '第一次分享不算朋友回應');

-- 通知中心看得到、帶菜名
select tests.login_as(:'a');
select is((select post_title from public.my_notifications() where type = 'first_share'), '菜', '通知中心帶菜名');
select throws_ok($$select * from private.first_share_notified$$, '42501', null, '使用者讀不到紀錄表');
select lives_ok($$update public.user_settings set notify = notify || '{"first_share": false}' where user_id = auth.uid()$$, '可以自己關掉');
select tests.logout();

select * from finish();
rollback;
