-- 送出的好友邀請：等待中、被刪除後繼續顯示 30 天、成為好友或封鎖後消失、別人看不到
begin;
select plan(22);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('f@zhusha.test') as f \gset

create temp table u as select :'a'::uuid as a, :'b'::uuid as b, :'c'::uuid as c, :'f'::uuid as f;
grant select on u to public;

-- F 是 A、B、C 的共同好友
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(f, x), greatest(f, x), 'accepted', f, 'invite', now() from u, lateral (values (a), (b), (c)) v(x);

set local role anon;
select throws_ok($$select * from public.my_sent_friend_requests()$$, '42501', null, '匿名不能讀送出的邀請');
reset role;
select tests.login_as(:'a');
select throws_ok($$select * from public.friend_request_waiting$$, '42501', null, 'App 讀不到等待紀錄的表');

select is((select public.send_friend_request(:'b')), 'requested', 'A 邀請 B');
select results_eq($$select user_id from public.my_sent_friend_requests()$$, $$select b from u$$, '等待中的列出來');
select results_eq($$select mutual_names, more_mutuals, mutual_ids from public.my_sent_friend_requests()$$, $$select array['f']::text[], false, array[f] from u$$, '帶共同好友');

select tests.login_as(:'b');
select is_empty($$select * from public.my_sent_friend_requests()$$, '收到邀請的人沒有送出的邀請');
select is((select public.respond_friend_request((select friendship_id from public.my_friend_requests()), false)), 'declined', 'B 刪除');

select tests.login_as(:'a');
select results_eq($$select user_id from public.my_sent_friend_requests()$$, $$select b from u$$, '被刪除後照樣列著');
select results_eq($$select mutual_names, more_mutuals, mutual_ids from public.my_sent_friend_requests()$$, $$select array['f']::text[], false, array[f] from u$$, '被刪除後共同好友照常顯示，看不出被拒絕');
select ok(private.can_see_identity(:'b'), '還看得到對方的身分');
select is((select public.send_friend_request(:'b')), 'requested', '30 天內再送');
select is((select count(*)::int from public.my_sent_friend_requests()), 1, '不會列兩次');

select tests.logout();
update public.friend_request_waiting set expires_at = now() - interval '1 second';
select tests.login_as(:'a');
select is_empty($$select * from public.my_sent_friend_requests()$$, '超過期限就不列');

-- 對方不讓人找到：照常回已送出，也列出來
select tests.login_as(:'c');
update public.user_settings set suggest_me = false where user_id = auth.uid();
select tests.login_as(:'a');
select is((select public.send_friend_request(:'c')), 'requested', 'A 邀請不讓人找到的 C');
select results_eq($$select user_id from public.my_sent_friend_requests()$$, $$select c from u$$, '沒有真的建立也列出來');

-- 對方反過來邀請我：等待紀錄清掉
select tests.login_as(:'c');
update public.user_settings set suggest_me = true where user_id = auth.uid();
select is((select public.send_friend_request(:'a')), 'requested', 'C 邀請 A');
select tests.login_as(:'a');
select is_empty($$select * from public.my_sent_friend_requests()$$, '對方邀請我之後不再列');
select is((select public.send_friend_request(:'c')), 'befriended', 'A 接受');
select is_empty($$select * from public.my_sent_friend_requests()$$, '成為好友後不列');

-- 封鎖
select tests.logout();
select private.keep_waiting(:'a', :'b', now() + interval '1 day');
select tests.login_as(:'b');
select lives_ok(format('select public.block_user(%L)', :'a'), 'B 封鎖 A');
select tests.login_as(:'a');
select is_empty($$select * from public.my_sent_friend_requests()$$, '封鎖之後不列');

select is(has_function_privilege('service_role', 'public.my_sent_friend_requests()', 'execute'), false, '服務權限不能呼叫');

select * from finish();
rollback;
