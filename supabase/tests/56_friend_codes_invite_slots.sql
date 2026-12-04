-- 2-17 好友代號的限速與格式、「我發出的邀請」my_invites 的格子（token 只給發的人、已加入的格子封鎖後仍有名字與頭像）
-- 代號與好友邀請的主要流程在 49_friends_blocks.sql
begin;
select plan(34);

select tests.create_user('p@zhusha.test') as p \gset
select tests.create_user('q@zhusha.test') as q \gset
select tests.create_user('r@zhusha.test') as r \gset
select tests.create_user('s@zhusha.test') as s \gset
select tests.create_user('t@zhusha.test') as t \gset

---------------------------------------------------------------------------
-- 代號：格式與重新產生
---------------------------------------------------------------------------
select tests.login_as(:'t');
select public.my_friend_code() as t_code \gset
select ok(:'t_code'::text ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$', '6 碼，沒有容易看錯的字');
select tests.logout();
select is((select count(*)::int from public.friend_codes), 1, '資料庫存一列');
select throws_ok($$insert into public.friend_codes (user_id, code) values (private.uuid_v7(), 'abc123')$$, '23514', null, '小寫的代號寫不進去');
select throws_ok(format($$insert into public.friend_codes (user_id, code) values ('%s', '%s')$$, :'s', :'t_code'), '23505', null, '代號全站不重複');
select throws_ok(format($$insert into public.friend_codes (user_id, code) values ('%s', 'ABCDE0')$$, :'s'), '23514', null, '不接受 0');

---------------------------------------------------------------------------
-- 限速：每人每小時 20 次
---------------------------------------------------------------------------
select tests.login_as(:'s');
select is((select count(*)::int from generate_series(1, 20) g, lateral public.find_by_friend_code(repeat('X', 5 + g % 2)) f where f.result = 'not_found'), 20, '前 20 次照常回答');
select is((select result from public.find_by_friend_code(:'t_code')), 'rate_limited', '第 21 次先擋下，即使代號是對的');
select is((select user_id from public.find_by_friend_code(:'t_code')), null, '擋下時不給人');
select is(public.send_friend_request_by_code(:'t_code'), 'rate_limited', '用代號送邀請也算一次，一樣擋下');
select tests.logout();
select is((select count(*)::int from public.friendships), 0, '擋下時沒有留下邀請');
select is((select count(*)::int from public.friend_code_lookups where user_id = :'s'), 20, '擋下的不再記');
select is((select count(*)::int from information_schema.columns where table_name = 'friend_code_lookups' and column_name not in ('id', 'user_id', 'created_at')), 0, '紀錄只有使用者與時間，不存查的代號');

-- 一小時前的不算；一天前的查詢時清掉
update public.friend_code_lookups set created_at = now() - interval '2 hours' where user_id = :'s';
select tests.login_as(:'s');
select is((select result from public.find_by_friend_code(:'t_code')), 'ok', '過了一小時又可以查');
select tests.logout();
update public.friend_code_lookups set created_at = now() - interval '2 days' where user_id = :'s' and created_at < now() - interval '1 hour';
select tests.login_as(:'s');
select is((select result from public.find_by_friend_code(:'t_code')), 'ok', '再查一次');
select tests.logout();
select is((select count(*)::int from public.friend_code_lookups where user_id = :'s'), 2, '一天前的紀錄查詢時清掉了');

-- 對方停用：找不到，也不留下邀請
update public.user_profiles set status = 'suspended' where user_id = :'t';
select tests.login_as(:'q');
select is((select result from public.find_by_friend_code(:'t_code')), 'not_found', '對方停用：找不到');
select is(public.send_friend_request_by_code(:'t_code'), 'not_found', '對方停用：送不出去');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'t';

---------------------------------------------------------------------------
-- 我發出的邀請：格子
---------------------------------------------------------------------------
update public.app_config set invite_quota = 3;
select tests.login_as(:'p');
create temp table inv1 as select * from public.create_invite(private.uuid_v7());
grant select on inv1 to public;
create temp table inv2 as select * from public.create_invite(private.uuid_v7());
grant select on inv2 to public;
create temp table inv3 as select * from public.create_invite(private.uuid_v7());
grant select on inv3 to public;
select tests.logout();
update public.invites set created_at = now() - interval '3 days' where id = (select invite_id from inv1);
update public.invites set created_at = now() - interval '2 days' where id = (select invite_id from inv2);
update public.invites set created_at = now() - interval '1 day' where id = (select invite_id from inv3);

-- 前兩個被用掉：q、r 註冊（直接寫資料模擬 complete_google_signup 的結果）
update public.invites set status = 'accepted', token = null, accepted_at = now(), accepted_user_id = :'q'
  where id = (select invite_id from inv1);
update public.invites set status = 'accepted', token = null, accepted_at = now(), accepted_user_id = :'r'
  where id = (select invite_id from inv2);
select throws_ok(format($$update public.invites set token = 'x' where id = '%s'$$, (select invite_id from inv1)), '23514', null, '已接受的邀請不能留 token');
select throws_ok(format($$update public.invites set token = null where id = '%s'$$, (select invite_id from inv3)), '23514', null, '還沒用的邀請一定有 token');

select tests.login_as(:'p');
select is(jsonb_array_length(public.my_invites() -> 'invites'), 3, '三個名額三格');
select is(public.my_invites() -> 'invites' -> 0 ->> 'status', 'accepted', '依建立時間：第一格已加入');
select is(public.my_invites() -> 'invites' -> 0 ->> 'display_name', 'q', '已加入的格子有暱稱');
select is(public.my_invites() -> 'invites' -> 0 ->> 'user_id', :'q', '有對方的 user_id（讀頭像用）');
select is((public.my_invites() -> 'invites' -> 0 -> 'blocked')::text, 'false', '沒封鎖');
select is(public.my_invites() -> 'invites' -> 2 ->> 'token', (select token from inv3), '還沒用的格子給 token');
select is((public.my_invites() -> 'invites' -> 0) ? 'token', false, '已加入的格子沒有 token');

-- 別人的邀請與 token 看不到
select tests.login_as(:'s');
select is(jsonb_array_length(public.my_invites() -> 'invites'), 0, '別人的格子不會出現在我這裡');
select is(public.my_invites()::text like '%' || (select token from inv3) || '%', false, 'token 只給發的人');
select tests.logout();

-- 之後移除好友、封鎖：格子照樣有名字；封鎖時多一個 blocked
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(:'p'::uuid, :'q'::uuid), greatest(:'p'::uuid, :'q'::uuid), 'accepted', :'p', 'invite', now());
select tests.login_as(:'p');
select public.remove_friend(:'q');
select is(public.my_invites() -> 'invites' -> 0 ->> 'display_name', 'q', '移除好友之後格子仍顯示暱稱');
select public.block_user(:'r');
select is(public.my_invites() -> 'invites' -> 1 ->> 'display_name', 'r', '封鎖之後格子仍顯示暱稱');
select is((public.my_invites() -> 'invites' -> 1 -> 'blocked')::text, 'true', '封鎖時 blocked 為真');
select tests.logout();

-- 頭像：封鎖後、不是好友，仍讀得到自己邀請的人的頭像；別人讀不到
select tests.login_as(:'r');
select public.set_avatar(null);
select tests.logout();
insert into storage.objects (bucket_id, name) values ('photos', 'users/' || :'r' || '/avatar/' || private.uuid_v7() || '.webp');
select tests.login_as(:'r');
select public.set_avatar((regexp_match((select name from storage.objects where bucket_id = 'photos' and name like 'users/%/avatar/%' limit 1), '([0-9a-f-]{36})\.webp'))[1]::uuid);
select tests.login_as(:'p');
select is((select count(*)::int from public.photos where owner_type = 'avatar' and user_id = :'r'), 1, '封鎖了還是讀得到自己邀請的人的頭像資料列');
select is((select count(*)::int from storage.objects where bucket_id = 'photos' and name like 'users/' || :'r' || '/avatar/%'), 1, '頭像檔也讀得到');
select tests.login_as(:'s');
select is((select count(*)::int from public.photos where owner_type = 'avatar' and user_id = :'r'), 0, '別人讀不到');
select tests.logout();

select * from finish();
rollback;
