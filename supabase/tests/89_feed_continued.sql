-- feed_page 的 continued：接著做的紀錄帶來源的作者與菜名，看不到來源的人拿不到
begin;
select plan(10);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select tests.create_user('carol@zhusha.test') as carol \gset

-- alice 是看的人：和 bob、carol 是好友；bob 接著 carol 的菜做
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(a, b), greatest(a, b), 'accepted', a, 'invite', now()
from (values (:'alice'::uuid, :'bob'::uuid), (:'alice'::uuid, :'carol'::uuid), (:'bob'::uuid, :'carol'::uuid)) f(a, b);

create function pg_temp.publish(p_user uuid, p_title text, p_venue uuid default null) returns uuid language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
  v_cook uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, coalesce(p_venue, p_user));
  insert into public.cooks (id, user_id, version_id, title, cooked_on, visibility, status, published_at)
    values (v_cook, p_user, v_ver, p_title, current_date, 'friends', 'published', now());
  return v_cook;
end;
$$;
-- 以 p_viewer 的身分讀動態裡某一筆的 continued
create function pg_temp.continued(p_viewer uuid, p_cook uuid) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.login_as(p_viewer);
  select f.cook -> 'continued' into v from public.feed_page(null, null, 50) f where f.post_id = p_cook;
  perform tests.logout();
  return v;
end;
$$;

select pg_temp.publish(:'carol', '紅燒肉') as src \gset
select pg_temp.publish(:'bob', '我的紅燒肉', :'carol') as cont \gset
select pg_temp.publish(:'bob', '蔥油餅') as plain \gset
insert into public.cook_sources (cook_id, kind, source_cook_id) values (:'cont', 'continue', :'src');

select is(pg_temp.continued(:'alice', :'cont') ->> 'title', '紅燒肉', '帶來源的菜名');
select is(pg_temp.continued(:'alice', :'cont') ->> 'author_id', :'carol', '帶來源的作者');
select is(pg_temp.continued(:'alice', :'cont') ->> 'cook_id', :'src', '帶來源那一筆');
select is(pg_temp.continued(:'carol', :'cont') ->> 'author_id', :'carol', '來源是自己的也給（畫面寫「你的」）');
select is(pg_temp.continued(:'alice', :'plain'), 'null'::jsonb, '沒有接著做是 null');

update public.cooks set visibility = 'private' where id = :'src';
select is(pg_temp.continued(:'alice', :'cont'), 'null'::jsonb, '來源改成只有自己');
update public.cooks set visibility = 'friends', deleted_at = now() where id = :'src';
select is(pg_temp.continued(:'alice', :'cont'), 'null'::jsonb, '來源刪掉了');
update public.cooks set deleted_at = null where id = :'src';

delete from public.friendships where user_low_id = least(:'alice'::uuid, :'carol'::uuid) and user_high_id = greatest(:'alice'::uuid, :'carol'::uuid);
select is(pg_temp.continued(:'alice', :'cont'), 'null'::jsonb, '不是來源作者的好友、看不到來源');

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
values (least(:'alice'::uuid, :'carol'::uuid), greatest(:'alice'::uuid, :'carol'::uuid), 'accepted', :'alice', 'invite', now());
select is(pg_temp.continued(:'alice', :'cont') ->> 'title', '紅燒肉', '加回好友又看得到');
select tests.login_as(:'carol');
select public.block_user(:'alice') is not null;
select tests.logout();
select is(pg_temp.continued(:'alice', :'cont'), 'null'::jsonb, '來源作者封鎖我');

select * from finish();
rollback;
