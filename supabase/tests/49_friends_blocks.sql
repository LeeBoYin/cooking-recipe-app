-- 2-03 好友與封鎖：好友清單、收到的好友邀請、不看動態、移除好友、封鎖與解除封鎖、確認或拒絕好友邀請
-- 好友 A–B、A–C；D 想加 A（還沒確認）；E 想加 A、被封鎖；F 和誰都不認識。
begin;
select plan(138);

create function tests.error_of(p_sql text)
returns text
language plpgsql
as $$
declare
  v_state text;
  v_msg text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text;
  return v_state || ': ' || v_msg;
end;
$$;
grant execute on function tests.error_of(text) to authenticated;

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

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select tests.create_user('e@zhusha.test') as e \gset
select tests.create_user('f@zhusha.test') as f \gset

create temp table u as select :'a'::uuid as a, :'b'::uuid as b, :'c'::uuid as c, :'d'::uuid as d, :'e'::uuid as e, :'f'::uuid as f;
grant select on u to public;

create function pg_temp.befriend(p_x uuid, p_y uuid, p_at timestamptz) returns void language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(p_x, p_y), greatest(p_x, p_y), 'accepted', p_x, 'invite', p_at);
$$;
create function pg_temp.request(p_from uuid, p_to uuid) returns uuid language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
  values (least(p_from, p_to), greatest(p_from, p_to), 'pending', p_from, 'friend_code')
  returning id;
$$;
select pg_temp.befriend(:'a', :'b', now() - interval '2 days');
select pg_temp.befriend(:'a', :'c', now() - interval '1 day');
select pg_temp.request(:'d', :'a') as req_d \gset
select pg_temp.request(:'e', :'a') as req_e \gset
insert into public.notifications (user_id, type, actor_ids) values (:'a', 'friend_request', array[:'e']::uuid[]);

-- B 的紀錄：一筆朋友看得到的、一筆只有自己、一筆草稿
select private.uuid_v7() as vb \gset
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b');
select private.uuid_v7() as b_old \gset
select private.uuid_v7() as b_new \gset
select private.uuid_v7() as b_priv \gset
select private.uuid_v7() as b_draft \gset
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'b_old', :'b', :'vb', '紅燒肉', '2026-11-01', 'published', 'friends', now() - interval '5 days'),
  (:'b_new', :'b', :'vb', '滷蛋', '2026-11-02', 'published', 'friends', now() - interval '4 days'),
  (:'b_priv', :'b', :'vb', '只給自己', '2026-11-03', 'published', 'private', now() - interval '1 day');
insert into public.cooks (id, user_id, title, cooked_on) values (:'b_draft', :'b', '草稿', '2026-11-04');

---------------------------------------------------------------------------
-- 權限：只有登入的人，App 不能直接寫
---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select * from public.my_friends()$$, '42501', null, '匿名不能讀好友清單');
select throws_ok($$select public.block_user('00000000-0000-0000-0000-000000000000')$$, '42501', null, '匿名不能封鎖');
reset role;

select tests.login_as(:'a');
select throws_ok($$insert into public.blocks (user_id, blocked_user_id) values (auth.uid(), (select f from u))$$, '42501', null, 'App 不能直接寫封鎖');
select throws_ok($$update public.friendships set status = 'accepted'$$, '42501', null, 'App 不能直接改好友關係');
select throws_ok($$insert into public.friend_preferences (user_id, friend_id, mute_feed) values (auth.uid(), (select b from u), true)$$, '42501', null, 'App 不能直接寫不看動態');

---------------------------------------------------------------------------
-- 好友清單
---------------------------------------------------------------------------
select is((select count(*)::int from public.my_friends()), 2, 'A 有兩位好友（還沒確認的不算）');
select is((select friend_id from public.my_friends() limit 1), :'b'::uuid, '做過菜的好友排在沒做過的前面，即使比較早加');
select is((select latest_cook_title from public.my_friends() where friend_id = :'b'), '滷蛋', '最近做的一道菜：B 最新一筆我看得到的紀錄（不含只有自己和草稿）');
select is((select latest_cook_title from public.my_friends() where friend_id = :'c'), null, 'C 沒有紀錄就是空的');
select is((select display_name from public.my_friends() where friend_id = :'b'), 'b', '好友的暱稱');
select is((select muted from public.my_friends() where friend_id = :'b'), false, '預設沒有設不看動態');
select is((select count(*)::int from public.user_identities where user_id = :'b'), 1, 'A 讀得到好友的公開身分');

select tests.login_as(:'f');
select is((select count(*)::int from public.my_friends()), 0, '沒有好友的人是空的');
select tests.login_as(:'b');
select is((select count(*)::int from public.my_friends()), 1, 'B 只看到自己的好友');
select is((select latest_cook_title from public.my_friends()), null, 'B 的好友 A 沒有紀錄');

---------------------------------------------------------------------------
-- 不看動態：只有設定的人知道
---------------------------------------------------------------------------
select tests.login_as(:'a');
select lives_ok($$select public.set_friend_muted((select b from u), true)$$, 'A 對好友 B 設不看動態');
select is((select muted from public.my_friends() where friend_id = :'b'), true, 'A 的清單顯示不看動態');
select is((select count(*)::int from public.friend_preferences), 1, 'A 讀得到自己的設定');
select tests.login_as(:'b');
select is((select muted from public.my_friends()), false, 'B 的清單看不出被設了不看動態');
select is((select count(*)::int from public.friend_preferences), 0, 'B 讀不到 A 的設定');
select tests.login_as(:'a');
select lives_ok($$select public.set_friend_muted((select b from u), false)$$, '再改回來');
select is((select muted from public.my_friends() where friend_id = :'b'), false, '恢復看動態');
select is(tests.error_of($$select public.set_friend_muted((select f from u), true)$$), 'P0002: not_friends', '不是好友不能設不看動態');
select is(tests.error_of($$select public.set_friend_muted((select d from u), true)$$), 'P0002: not_friends', '還沒確認的邀請也不能設');
select is(tests.error_of($$select public.set_friend_muted((select b from u), null)$$), '22023: invalid_argument', '沒給值不行');

---------------------------------------------------------------------------
-- 收到的好友邀請與確認
---------------------------------------------------------------------------
select is((select count(*)::int from public.my_friend_requests()), 2, 'A 收到兩個邀請');
select is((select display_name from public.my_friend_requests() where user_id = :'d'), 'd', '看得到對方是誰');
select is((select count(*)::int from public.user_identities where user_id = :'d'), 1, '還沒確認的邀請：看得到對方的公開身分');
select is((select count(*)::int from public.user_identities where user_id = :'f'), 0, '和不認識的人沒有邀請就看不到');
select tests.login_as(:'d');
select is((select count(*)::int from public.my_friend_requests()), 0, '送出邀請的人沒有收到的邀請');
select is((select count(*)::int from public.user_identities where user_id = :'a'), 1, '送出邀請的人看得到對方的公開身分');
select is((select public.respond_friend_request(:'req_d', true)), 'gone', '自己送出的邀請不能自己確認');
select tests.login_as(:'f');
select is((select public.respond_friend_request(:'req_d', true)), 'gone', '第三人不能確認別人的邀請');
select tests.login_as(:'a');
select is((select public.respond_friend_request(:'req_d', true)), 'accepted', 'A 確認 D 的邀請');
select is((select count(*)::int from public.my_friends()), 3, 'A 有三位好友');
select is((select status from public.friendships where id = :'req_d'), 'accepted', '好友關係成立');
select isnt((select accepted_at from public.friendships where id = :'req_d'), null, '記下確認的時間');
select is((select via from public.friendships where id = :'req_d'), 'friend_code', '怎麼加的不變');
select is((select public.respond_friend_request(:'req_d', true)), 'gone', '已經處理過的邀請');
select is((select public.respond_friend_request(:'req_e', false)), 'declined', 'A 刪除 E 的邀請');
select is((select count(*)::int from public.friendships where id = :'req_e'), 0, '拒絕就直接刪掉');
select is((select count(*)::int from public.my_friend_requests()), 0, '沒有待確認的邀請了');
select throws_ok($$select public.respond_friend_request('00000000-0000-0000-0000-000000000000', null)$$, '22023', null, '沒給 true／false 不行');

-- 對方可以再送一次（沒有紀錄「被拒絕」）
select tests.logout();
select pg_temp.request(:'e', :'a') as req_e2 \gset
select tests.login_as(:'a');
select is((select count(*)::int from public.my_friend_requests()), 1, '被拒絕的人可以再送邀請');

---------------------------------------------------------------------------
-- 移除好友
---------------------------------------------------------------------------
select lives_ok($$select public.set_friend_muted((select b from u), true)$$, '先設不看動態');
select is((select count(*)::int from public.cooks where id = :'b_new'), 1, '移除前 A 看得到 B 的紀錄');
select lives_ok($$select public.remove_friend((select b from u))$$, 'A 移除好友 B');
select is((select count(*)::int from public.my_friends() where friend_id = :'b'), 0, '清單沒有 B 了');
select is((select count(*)::int from public.cooks where id = :'b_new'), 0, '看不到 B 的紀錄了（照新的關係判斷）');
select is(tests.error_of($$select public.remove_friend((select b from u))$$), 'P0002: not_friends', '已經不是好友');
select is(tests.error_of($$select public.remove_friend((select e from u))$$), 'P0002: not_friends', '還沒確認的邀請不能用移除好友');
select is((select count(*)::int from public.friend_preferences), 0, '不看動態的設定一起清掉');
select is((select count(*)::int from public.my_friends() where friend_id = :'c'), 1, '其他好友不受影響');
select tests.login_as(:'b');
select is((select count(*)::int from public.notifications), 0, '對方沒有收到任何通知');
select is((select count(*)::int from public.my_friends()), 0, 'B 的清單也沒有 A 了');

---------------------------------------------------------------------------
-- 封鎖
---------------------------------------------------------------------------
select tests.login_as(:'a');
select lives_ok($$select public.set_friend_muted((select c from u), true)$$, '對 C 設不看動態');
select lives_ok($$select public.block_user((select c from u))$$, 'A 封鎖好友 C');
select is((select count(*)::int from public.my_friends() where friend_id = :'c'), 0, '好友關係刪掉了');
select is((select count(*)::int from public.friend_preferences), 0, '不看動態的設定刪掉了');
select is((select count(*)::int from public.blocks), 1, 'A 讀得到自己的封鎖');
select is((select display_name from public.my_blocks() where blocked_user_id = :'c'), 'c', '封鎖清單看得到對方的暱稱');
select is((select count(*)::int from public.user_identities where user_id = :'c'), 0, '封鎖後看不到對方的公開身分（互相匿名）');
select lives_ok($$select public.block_user((select c from u))$$, '重複封鎖不會出錯');
select is((select count(*)::int from public.blocks), 1, '還是一筆');
select tests.login_as(:'c');
select is((select count(*)::int from public.blocks), 0, '被封鎖的人讀不到封鎖');
select is((select count(*)::int from public.my_blocks()), 0, '被封鎖的人的封鎖清單是空的');
select is((select count(*)::int from public.notifications), 0, '被封鎖的人沒有收到通知');
select is((select count(*)::int from public.user_identities where user_id = :'a'), 0, '被封鎖的人也看不到封鎖的人');
select tests.login_as(:'a');

-- 封鎖會一併清掉還沒確認的邀請與那則通知
select lives_ok($$select public.block_user((select e from u))$$, '封鎖有待確認邀請的人');
select is((select count(*)::int from public.my_friend_requests()), 0, '待確認的邀請沒了');
select is((select count(*)::int from public.friendships where requested_by = :'e'), 0, '邀請的資料刪掉了');
select is((select count(*)::int from public.notifications where type = 'friend_request'), 0, '好友邀請的通知也刪掉了');

select is(tests.error_of($$select public.block_user((select a from u))$$), '22023: cannot_block_self', '不能封鎖自己');
select is(tests.error_of($$select public.block_user('00000000-0000-0000-0000-000000000099')$$), 'P0002: user_not_found', '找不到這個人');

-- 解除封鎖：不會恢復好友
select lives_ok($$select public.unblock_user((select c from u))$$, '解除封鎖');
select is((select count(*)::int from public.blocks), 1, '只解除 C，E 還在');
select is((select count(*)::int from public.my_friends() where friend_id = :'c'), 0, '解除封鎖不會自動變回好友');
select lives_ok($$select public.unblock_user((select f from u))$$, '沒封鎖過也不會出錯');

---------------------------------------------------------------------------
-- 好友代號
---------------------------------------------------------------------------
select tests.login_as(:'a');
select public.my_friend_code() as a_tok \gset
select ok(:'a_tok'::text ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$', 'A 有 6 碼好友代號');
select is(public.my_friend_code(), :'a_tok', '再讀還是同一組（任何裝置看到的都一樣）');
select throws_ok($$select * from public.user_profiles$$, '42501', null, 'App 不能直接讀帳號狀態');
select is((select count(*)::int from public.friend_codes), 1, 'A 讀得到自己的好友代號');
select is((select code from public.friend_codes), :'a_tok'::text, '就是函式給的那一組');
select throws_ok($$insert into public.friend_codes (user_id, code) values (auth.uid(), 'ABCDEF')$$, '42501', null, 'App 不能直接寫好友代號');
select throws_ok($$update public.friend_codes set code = 'ABCDEF'$$, '42501', null, 'App 不能直接改好友代號');
select throws_ok($$select * from public.friend_code_lookups$$, '42501', null, '查詢紀錄 App 讀不到');
select tests.login_as(:'b');
select public.my_friend_code() as b_tok \gset
select isnt(:'b_tok'::text, :'a_tok'::text, '每人不一樣');
select tests.login_as(:'f');
select public.my_friend_code() as f_tok \gset
select is((select count(*)::int from public.friend_codes where user_id = :'a'), 0, '陌生人讀不到別人的好友代號');
select is((select count(*)::int from public.friend_codes), 1, '只讀得到自己的');
select tests.login_as(:'d');
select is((select count(*)::int from public.friend_codes), 0, '好友讀不到別人的好友代號（自己還沒產生也是空的）');
select is((select count(*)::int from public.friend_codes where code = :'a_tok'), 0, '拿代號查也查不到');
select tests.logout();
set local role anon;
select throws_ok($$select * from public.friend_codes$$, '42501', null, '匿名讀不到好友代號');
reset role;
select tests.login_as(:'f');

-- 查代號
select is((select result from public.find_by_friend_code(:'a_tok')), 'ok', 'F 查 A 的代號：可以加');
select is((select display_name from public.find_by_friend_code(:'a_tok')), 'a', '看得到對方的暱稱');
select is((select user_id from public.find_by_friend_code(:'a_tok')), :'a'::uuid, '給 user_id（讀頭像用）');
select is((select result from public.find_by_friend_code(' ' || lower(:'a_tok') || ' ')), 'ok', '去掉空白、不分大小寫');
select is((select result from public.find_by_friend_code(:'f_tok')), 'self', '自己的代號');
select is((select result from public.find_by_friend_code('XXXXXX')), 'not_found', '亂打的代號');
select is((select display_name from public.find_by_friend_code('XXXXXX')), null, '找不到時不給名字');
select is((select result from public.find_by_friend_code(null)), 'not_found', '沒有代號');
select is((select result from public.find_by_friend_code(substr(:'a_tok', 1, 5))), 'not_found', '只打一部分找不到（不做相近比對）');
select tests.login_as(:'d');
select is((select result from public.find_by_friend_code(:'a_tok')), 'friends', 'D 已經是 A 的好友');
select is(public.send_friend_request_by_code(:'a_tok'), 'already_friends', '已經是好友不會重複');
select tests.login_as(:'e');
select is((select result from public.find_by_friend_code(:'a_tok')), 'not_found', 'E 被 A 封鎖：看起來和找不到一樣');
select is(public.send_friend_request_by_code(:'a_tok'), 'not_found', '被封鎖的人加不了好友');
select is((select count(*)::int from public.friendships where requested_by = :'e' and status = 'pending'), 0, '也沒有留下邀請');
select tests.login_as(:'a');
select is(public.send_friend_request_by_code(:'a_tok'), 'self', '自己的代號不能加自己');
select is(public.send_friend_request_by_code('XXXXXX'), 'not_found', '亂打的代號不能加');

-- F 用 A 的代號：送出邀請，通知 A，等 A 確認
select tests.login_as(:'f');
select is(public.send_friend_request_by_code(:'a_tok'), 'requested', 'F 送出好友邀請');
select is((select status from public.friendships where requested_by = :'f'), 'pending', '要等對方確認，還不是好友');
select is((select via from public.friendships where requested_by = :'f'), 'friend_code', '記下是好友代號');
select is(public.send_friend_request_by_code(:'a_tok'), 'already_requested', '不會重複送出');
select is((select result from public.find_by_friend_code(:'a_tok')), 'pending_sent', '查詢顯示已經送出');
select is((select count(*)::int from public.my_friends()), 0, 'F 在對方確認前沒有好友');
select tests.login_as(:'a');
select is((select count(*)::int from public.notifications where type = 'friend_request' and actor_ids = array[:'f'::uuid]), 1, 'A 收到好友邀請的通知');
select is((select count(*)::int from public.my_friend_requests() where user_id = :'f'), 1, 'A 的待確認清單有 F');
select is((select public.respond_friend_request(friendship_id, true) from public.my_friend_requests() where user_id = :'f'), 'accepted', 'A 確認');
select is((select count(*)::int from public.my_friends() where friend_id = :'f'), 1, 'F 成為 A 的好友');

-- 雙方都想加：對方已經邀請過我，直接成為好友
select tests.login_as(:'b');
select is(public.send_friend_request_by_code(:'a_tok'), 'requested', 'B 送出邀請');
select tests.login_as(:'a');
select is((select result from public.find_by_friend_code(:'b_tok')), 'pending_received', 'A 查 B 的代號：B 已經邀請過我');
select is(public.send_friend_request_by_code(:'b_tok'), 'befriended', 'A 用 B 的代號：直接成為好友');
select is((select count(*)::int from public.my_friends() where friend_id = :'b'), 1, 'A、B 又是好友了');
select is((select count(*)::int from public.my_friend_requests()), 0, '沒有待確認的邀請了');

-- 拒絕之後可以再送，通知只留最新一則
select public.remove_friend(:'b');
select tests.login_as(:'b');
select is(public.send_friend_request_by_code(:'a_tok'), 'requested', 'B 再送邀請');
select tests.login_as(:'a');
select is((select public.respond_friend_request(friendship_id, false) from public.my_friend_requests() where user_id = :'b'), 'declined', 'A 刪除邀請');
select tests.login_as(:'b');
select is(public.send_friend_request_by_code(:'a_tok'), 'requested', 'B 可以再送');
select tests.login_as(:'a');
select is((select count(*)::int from public.notifications where type = 'friend_request' and actor_ids = array[:'b'::uuid]), 1, '同一個人的邀請通知只留一則');

-- 重新產生：舊的失效，已經送出的邀請不受影響
select public.regenerate_friend_code() as a_tok2 \gset
select isnt(:'a_tok2'::text, :'a_tok'::text, '換了新的代號');
select is(public.my_friend_code(), :'a_tok2', '之後讀到的是新的');
select tests.login_as(:'c');
select is(public.send_friend_request_by_code(:'a_tok'), 'not_found', '舊代號失效');
select is((select result from public.find_by_friend_code(:'a_tok')), 'not_found', '舊代號查詢也失效');
select tests.login_as(:'a');
select is((select count(*)::int from public.my_friend_requests() where user_id = :'b'), 1, '已經送出的邀請還在');

-- 匿名、停用的主人
select tests.logout();
set local role anon;
select throws_ok($$select public.my_friend_code()$$, '42501', null, '匿名不能讀好友代號');
select throws_ok($$select * from public.find_by_friend_code('XXXXXX')$$, '42501', null, '匿名不能查代號');
select throws_ok($$select public.send_friend_request_by_code('XXXXXX')$$, '42501', null, '匿名不能加好友');
reset role;
update public.user_profiles set status = 'suspended' where user_id = :'b';
select tests.login_as(:'e');
select is(public.send_friend_request_by_code(:'b_tok'), 'not_found', '停用的帳號：代號失效');
select tests.logout();
update public.user_profiles set status = 'active' where user_id = :'b';

-- 停用的帳號不能用
select tests.logout();
update public.user_profiles set status = 'suspended' where user_id = :'a';
select tests.login_as(:'a');
select throws_ok($$select * from public.my_friends()$$, '42501', null, '停用的帳號不能讀好友清單');
select throws_ok($$select public.block_user((select f from u))$$, '42501', null, '停用的帳號不能封鎖');

select * from finish();
rollback;
