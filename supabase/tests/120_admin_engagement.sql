-- 2-154 後台的社群與參與：人數與次數算得對、沒有紀錄的日子不當成 0、只回統計、只有服務權限呼叫得到
begin;
select plan(29);

-- 本機資料庫可能有別的資料：這個交易裡先清空（最後 rollback）
truncate public.product_events;
delete from public.friendships;
delete from auth.users;

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';

create function pg_temp.g(p_admin uuid) returns jsonb language sql as $$ select public.admin_get_engagement(p_admin) $$;
-- N 天前（台灣日曆）的中午；今天用現在，免得跑到未來
create function pg_temp.ago(p_days integer) returns timestamptz language sql as $$
  select case when p_days = 0 then now()
    else (((now() at time zone 'Asia/Taipei')::date - p_days)::timestamp + interval '12 hours') at time zone 'Asia/Taipei' end $$;
create function pg_temp.open(p_user uuid, p_days integer, p_installed boolean default false) returns void language sql as $$
  insert into public.product_events (analytics_id, session_id, name, screen, app_version, platform, installed, at)
  select a.analytics_id, gen_random_uuid(), 'app.open', 'home', '1.0', 'ios', p_installed, pg_temp.ago(p_days)
  from public.analytics_identities a where a.user_id = p_user $$;
create function pg_temp.cook(p_user uuid, p_days integer, p_visibility text default 'friends') returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7(); c uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id) values (v, p_user);
  insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, visibility, published_at)
    values (c, p_user, v, '私人菜名', '私人內文', current_date, 'published', p_visibility, pg_temp.ago(p_days));
  insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at)
    values (c, 'cook', p_user, p_user, p_visibility, pg_temp.ago(p_days)) on conflict (id) do nothing;
  return c;
end $$;

select is(pg_temp.g(:'admin') -> 'daily', '[]'::jsonb, '從沒記過打開 App：沒有每日的數字');
select is(pg_temp.g(:'admin') -> 'first_open_on', 'null'::jsonb, '沒有開始的那一天');

-- a 今天（兩次）、3 天前；b 5 天前；c 10 天前；d 40 天前；e 從沒打開
select pg_temp.open(:'a', 0, true), pg_temp.open(:'a', 0), pg_temp.open(:'a', 3);
select pg_temp.open(:'b', 5), pg_temp.open(:'c', 10), pg_temp.open(:'d', 40);
select is(pg_temp.g(:'admin') -> 'active' -> 'today', '1'::jsonb, '今天：同一個人打開兩次算一個');
select is(pg_temp.g(:'admin') -> 'active' -> 'week', '2'::jsonb, '最近 7 天：a、b');
select is(pg_temp.g(:'admin') -> 'active' -> 'month', '3'::jsonb, '最近 28 天：a、b、c');
select is(jsonb_array_length(pg_temp.g(:'admin') -> 'daily'), 41, '從開始記的那一天畫到今天');
select is(pg_temp.g(:'admin') #> '{daily,40}', jsonb_build_object('day', (now() at time zone 'Asia/Taipei')::date, 'dau', 1, 'wau', 2, 'mau', 3), '最後一點是今天，和目前的人數一致');
select is(pg_temp.g(:'admin') #> '{daily,5,wau}', 'null'::jsonb, '記不滿 7 天的那幾天沒有 WAU');
select is(pg_temp.g(:'admin') #> '{daily,6,wau}', '1'::jsonb, '滿 7 天才有');
select is(pg_temp.g(:'admin') #> '{daily,26,mau}', 'null'::jsonb, '記不滿 28 天沒有 MAU');
select is(pg_temp.g(:'admin') #> '{daily,10,dau}', '0'::jsonb, '有在記、沒人打開的那天是 0');
select is(pg_temp.g(:'admin') #> '{active,days}', '[2, 1, 0, 0, 0]'::jsonb, 'b、c 打開 1 天，a 打開 2 天');
select is(pg_temp.g(:'admin') #> '{active,installed}', '1'::jsonb, '從主畫面打開過的算裝了');

-- a–b、a–c 是好友；b–d 還沒答應
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'a'::uuid, u), greatest(:'a'::uuid, u), 'accepted', :'a', 'invite', now() from unnest(array[:'b', :'c']::uuid[]) u;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
  values (least(:'b'::uuid, :'d'::uuid), greatest(:'b'::uuid, :'d'::uuid), 'pending', :'b', 'friend_code');
select is(pg_temp.g(:'admin') #> '{friends,buckets}', '[3, 2, 1, 0, 0, 0, 0]'::jsonb, '好友數的分佈：每個人都算，還沒答應的不算');
select is(pg_temp.g(:'admin') #> '{friends,average}', '0.7'::jsonb, '平均 4／6');
select is(pg_temp.g(:'admin') #> '{active,has_friend}', '3'::jsonb, '在用的人裡有好友的');

-- a 發兩筆（一筆只有自己）、上一個 28 天一筆；b 回應 a，a 也按自己的；c 只看
select pg_temp.cook(:'a', 2) as k1 \gset
select pg_temp.cook(:'a', 1, 'private') as k2 \gset
select pg_temp.cook(:'d', 40) as k3 \gset
insert into public.reactions (user_id, post_id, kind) values (:'b', :'k1', 'yummy'), (:'a', :'k1', 'yummy');
insert into public.comments (id, post_id, user_id, text) values (private.uuid_v7(), :'k1', :'b', '私人留言');
select is(pg_temp.g(:'admin') #> '{active,cooked}', '1'::jsonb, '28 天內寫過紀錄的人');
select is(pg_temp.g(:'admin') #> '{active,sharers}', '1'::jsonb, '有分享的：a');
select is(pg_temp.g(:'admin') #> '{active,responders}', '1'::jsonb, '只回應、沒分享的：b；a 不重複算');
select is(pg_temp.g(:'admin') -> 'shared_cooks', '{"count": 1, "answered": 1, "responses": 2}'::jsonb, '朋友看得到的紀錄才算，自己按的不算回應');
select is(pg_temp.g(:'admin') #> '{weekly,11,cooks}', '2'::jsonb, '這一週的紀錄');
select is(pg_temp.g(:'admin') #> '{weekly,11,reactions}', '2'::jsonb, '這一週的反應');

-- 邀請：使用者發的算，管理員發的不算
insert into public.invites (id, invited_by, status, counts_toward_quota, token) values
  (private.uuid_v7(), :'a', 'pending', true, repeat('a', 40)), (private.uuid_v7(), :'admin', 'pending', false, repeat('b', 40));
select is(pg_temp.g(:'admin') -> 'invites', '{"created": 1, "accepted": 0}'::jsonb, '只算使用者發的邀請');

-- 留存：a～e 和管理員都在 20 天前註冊，第 1 週（13～7 天前）只有 c 打開
alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles set created_at = pg_temp.ago(20);
alter table public.user_profiles enable trigger set_timestamps;
select is(pg_temp.g(:'admin') -> 'retention', '[{"week": 1, "eligible": 6, "returned": 1}]'::jsonb, '只算已經過完的那一週');

select ok(pg_temp.g(:'admin')::text !~ '私人', '不回菜名、內文、留言');
select ok(position(:'a' in pg_temp.g(:'admin')::text) = 0
  and position((select analytics_id::text from public.analytics_identities where user_id = :'a') in pg_temp.g(:'admin')::text) = 0, '不回使用者 ID 與分析 ID');

set local role service_role;
select lives_ok(format($$select public.admin_get_engagement(%L)$$, :'admin'), '服務權限呼叫得到');
select throws_ok(format($$select public.admin_get_engagement(%L)$$, :'a'), '42501', null, '參數不是管理員也不行');
reset role;
select tests.login_as(:'a');
select throws_ok(format($$select public.admin_get_engagement(%L)$$, :'admin'), '42501', null, '一般使用者呼叫不到');
select tests.logout();

select * from finish();
rollback;
