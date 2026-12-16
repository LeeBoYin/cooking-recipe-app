-- 2-84 好友清單照做菜的日期排序
-- A 是看的人。B 很早加、最近做過菜；C 剛補記一筆很久以前的菜（發佈時間最新）；D 只有「只給自己」的紀錄；E 剛加、沒有紀錄
begin;
select plan(4);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'a'::uuid, f.id), greatest(:'a'::uuid, f.id), 'accepted', :'a'::uuid, 'invite', now() - f.ago
from (values (:'b'::uuid, interval '4 days'), (:'c'::uuid, interval '3 days'),
             (:'d'::uuid, interval '2 days'), (:'e'::uuid, interval '1 day')) f(id, ago);

create function pg_temp.cook(p_user uuid, p_title text, p_day date, p_published timestamptz, p_visibility text default 'friends')
returns void language plpgsql as $$
declare
  v_ver uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, venue_user_id) values (v_ver, p_user, p_user);
  insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
    values (private.uuid_v7(), p_user, v_ver, p_title, p_day, 'published', p_visibility, p_published);
end;
$$;

select pg_temp.cook(:'b', '紅燒肉', '2026-11-20', now() - interval '10 days');
select pg_temp.cook(:'c', '滷蛋', '2026-11-10', now() - interval '9 days');
select pg_temp.cook(:'c', '去年的湯', '2025-03-01', now());
select pg_temp.cook(:'d', '只給自己', '2026-11-30', now(), 'private');

select tests.login_as(:'a');
select is(
  (select array_agg(friend_id) from public.my_friends()),
  array[:'b', :'c', :'e', :'d']::uuid[],
  '照做的日期新到舊；沒有看得到的紀錄的排最後，新加的在前');
select is((select latest_cook_title from public.my_friends() where friend_id = :'b'), '紅燒肉', '最近做的一道菜');
select is((select latest_cook_title from public.my_friends() where friend_id = :'c'), '滷蛋', '看做的日期：剛補記的舊菜不算最近');
select is((select latest_cook_title from public.my_friends() where friend_id = :'d'), null, '只給自己的紀錄不算');
select tests.logout();

select * from finish();
rollback;
