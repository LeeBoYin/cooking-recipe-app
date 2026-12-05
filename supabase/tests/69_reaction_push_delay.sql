-- 反應通知的推播延遲：反應通知只記 push_due_at、其他類型不記；cron 認領到期的；
-- push_prepare 帶 reaction_kinds、全取消了不推；新函式與設定的權限
-- A 收通知（有訂閱）；B 是 A 的好友；C 也是 A 的好友，但沒有訂閱。
begin;
select plan(20);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'b'::uuid, :'c'::uuid), greatest(:'b'::uuid, :'c'::uuid), 'accepted', :'b', 'invite', now());

select tests.login_as(:'a');
select public.subscribe_push('https://push.example.test/ep-a', repeat('p', 87), repeat('a', 22), 'ios');
select tests.logout();

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as cc \gset
insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a'), (:'vc', :'c', :'c');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now()),
  (:'cc', :'c', :'vc', 'C的滷蛋', '2026-11-20', 'published', 'friends', now());
delete from public.notifications;

---------------------------------------------------------------------------
-- 設定
---------------------------------------------------------------------------
select is((select reaction_push_delay_minutes from public.app_config), 3, '延遲預設 3 分鐘');
select throws_ok($$update public.app_config set reaction_push_delay_minutes = 0$$, '23514', null, '延遲至少 1 分鐘');
select throws_ok($$update public.app_config set reaction_push_delay_minutes = 61$$, '23514', null, '延遲最多 60 分鐘');
select ok(exists (select 1 from cron.job where jobname = 'reaction-push'), '每分鐘送到期反應推播的排程存在');

---------------------------------------------------------------------------
-- 反應通知：記預計送出的時間；其他類型不記；沒訂閱的人不記
---------------------------------------------------------------------------
select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select public.toggle_reaction(:'cc', 'yummy');
select tests.logout();
select is((select push_due_at from public.notifications where user_id = :'a' and type = 'reaction'), now() + interval '3 minutes', '有訂閱：反應通知記下 3 分鐘後送');
select is((select count(*)::int from public.notifications where user_id = :'c' and type = 'reaction' and push_due_at is null), 1, '沒有訂閱：不記');

insert into public.wishes (id, user_id, title, source_cook_id, shared_to_feed)
  values (private.uuid_v7(), :'b', '紅燒肉', :'ca', true);
select is((select push_due_at from public.notifications where user_id = :'a' and type = 'wish_your_cook'), null, '其他類型不延遲（立刻推，不記 push_due_at）');

-- 合併進去的反應不再改時間
select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'reaction'), 1, '同一則反應通知合併');
select is((select push_due_at from public.notifications where user_id = :'a' and type = 'reaction'), now() + interval '3 minutes', '合併不改預計送出的時間');

---------------------------------------------------------------------------
-- 到期的由排程認領
---------------------------------------------------------------------------
select id as nid from public.notifications where user_id = :'a' and type = 'reaction' \gset
select id as wid from public.notifications where user_id = :'a' and type = 'wish_your_cook' \gset
select private.dispatch_due_pushes();
select isnt((select push_due_at from public.notifications where id = :'nid'), null, '還沒到期的不動');
update public.notifications set push_due_at = now() - interval '1 minute' where id = :'nid';
select private.dispatch_due_pushes();
select is((select push_due_at from public.notifications where id = :'nid'), null, '到期的被認領（清掉，不會重複送）');
update public.notifications set push_due_at = now() - interval '2 hours' where id = :'nid';
select private.dispatch_due_pushes();
select is((select push_due_at from public.notifications where id = :'nid'), null, '超過 1 小時的不補送，直接清掉');

---------------------------------------------------------------------------
-- push_prepare：帶 reaction_kinds；全取消了不推；已讀不推
---------------------------------------------------------------------------
revoke all on all tables in schema public from service_role;
set local role service_role;
select is(public.push_prepare(:'nid') -> 'reaction_kinds', '["fire", "yummy"]'::jsonb, 'push_prepare：兩位按的種類取聯集');
select is(jsonb_typeof(public.push_prepare(:'wid') -> 'reaction_kinds'), 'null', 'push_prepare：其他類型的 reaction_kinds 是 null');
reset role;

insert into public.blocks (user_id, blocked_user_id) values (:'a', :'c');
set local role service_role;
select is(public.push_prepare(:'nid') -> 'reaction_kinds', '["yummy"]'::jsonb, 'push_prepare：被封鎖的人按的不算');
reset role;
delete from public.blocks where user_id = :'a';

select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'yummy');
select tests.logout();
select tests.login_as(:'c');
select public.toggle_reaction(:'ca', 'fire');
select tests.logout();
set local role service_role;
select is(public.push_prepare(:'nid'), null, 'push_prepare：延遲期間反應全取消了就不推');
reset role;

select tests.login_as(:'b');
select public.toggle_reaction(:'ca', 'love');
select tests.logout();
set local role service_role;
select is(public.push_prepare(:'nid') -> 'reaction_kinds', '["love"]'::jsonb, 'push_prepare：取消後又按，只算現在還在的');
reset role;
update public.notifications set read_at = now() where id = :'nid';
set local role service_role;
select is(public.push_prepare(:'nid'), null, 'push_prepare：延遲期間已讀就不推');
reset role;

---------------------------------------------------------------------------
-- 權限：使用者碰不到排程與派發函式
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok($$select private.dispatch_due_pushes()$$, '42501', null, '使用者不能呼叫 dispatch_due_pushes');
select throws_ok($$update public.notifications set push_due_at = now()$$, '42501', null, '手機不能改 push_due_at');
select tests.logout();

select * from finish();
rollback;
