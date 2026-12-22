-- 2-122 動態的 first_share：朋友第一次分享的紀錄。A 是看的人；B 是好友；D 不是好友
begin;
select plan(7);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
values (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());

create function pg_temp.publish(p_user uuid, p_after interval, p_visibility text default 'friends')
returns uuid language plpgsql as $$
declare v_ver uuid := private.uuid_v7(); v_id uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_id, p_user, v_ver, '菜', current_date, p_visibility, 'published', now() + p_after);
  return v_id;
end;
$$;
create function pg_temp.first_share(p_viewer uuid, p_post uuid) returns boolean language plpgsql as $$
declare v boolean;
begin
  perform tests.login_as(p_viewer);
  select (f.cook ->> 'first_share')::boolean into v from public.feed_page() f where f.post_id = p_post;
  perform tests.logout();
  return v;
end;
$$;

select pg_temp.publish(:'b', interval '-3 days', 'private') as b_private \gset
select pg_temp.publish(:'b', interval '-2 days') as b1 \gset
select pg_temp.publish(:'b', interval '-1 day') as b2 \gset
select pg_temp.publish(:'a', interval '-1 day') as a1 \gset

select is(pg_temp.first_share(:'a', :'b1'), true, '最早一筆朋友看得到的紀錄有標示（更早的只有自己看不算）');
select is(pg_temp.first_share(:'a', :'b2'), false, '之後的沒有');
select is(pg_temp.first_share(:'a', :'a1'), false, '自己的第一篇不標');
select is(pg_temp.first_share(:'b', :'b1'), false, '作者自己看也不標');
select is(pg_temp.first_share(:'b', :'b_private'), false, '只有自己看的不標');

update public.cooks set visibility = 'private' where id = :'b1';
select is(pg_temp.first_share(:'a', :'b2'), true, '第一篇改成只有自己看：標示移到下一篇');
update public.cooks set visibility = 'friends' where id = :'b1';
update public.cooks set deleted_at = now() where id = :'b1';
select is(pg_temp.first_share(:'a', :'b2'), true, '第一篇刪掉：標示移到下一篇');

select * from finish();
rollback;
