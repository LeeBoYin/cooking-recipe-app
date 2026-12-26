-- 2-04b 歡迎新朋友與可能認識的人：
--   歡迎卡片（建立、可見範圍、feed_page、新朋友拿掉、帳號刪除）、
--   直接送好友邀請（朋友的朋友、30 天內被刪除不通知、20 個上限）、可能認識的人、按 ×、兩張新表 App 讀不到
begin;
select plan(131);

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

select tests.create_user('i@zhusha.test') as i \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('k@zhusha.test') as k \gset
select tests.create_user('x@zhusha.test') as x \gset
select tests.create_user('s@zhusha.test') as s \gset

create temp table u as select :'i'::uuid as i, :'b'::uuid as b, :'c'::uuid as c, :'k'::uuid as k, :'x'::uuid as x, :'s'::uuid as s;
grant select on u to public;

create function pg_temp.befriend(p_x uuid, p_y uuid) returns void language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(p_x, p_y), greatest(p_x, p_y), 'accepted', p_x, 'invite', now());
$$;

-- 邀請者 I 的朋友：B、C、K；X 是陌生人
select pg_temp.befriend(:'i', :'b');
select pg_temp.befriend(:'i', :'c');
select pg_temp.befriend(:'i', :'k');

-- 新朋友 N、N2（邀請者的好友旗標為真）和 M（旗標為假）：Google 登入的帳號
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000a1', 'authenticated', 'authenticated', 'n@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000a2', 'authenticated', 'authenticated', 'n2@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now()),
  ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000a3', 'authenticated', 'authenticated', 'm@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now());
create temp table inv_n as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select i from u));
create temp table inv_n2 as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select i from u));
create temp table inv_m as select * from public.create_invite(private.uuid_v7(), null, 'free', false, (select i from u));
create temp table inv_x as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select i from u));
grant select on inv_n, inv_n2, inv_m, inv_x to public;

---------------------------------------------------------------------------
-- 權限：匿名不能呼叫；兩張新表 App 讀不到也寫不了
---------------------------------------------------------------------------
set local role anon;
select throws_ok($$select public.send_friend_request('00000000-0000-0000-0000-000000000000')$$, '42501', null, '匿名不能送好友邀請');
select throws_ok($$select * from public.friend_suggestions()$$, '42501', null, '匿名不能讀可能認識的人');
select throws_ok($$select public.dismiss_friend_suggestion('00000000-0000-0000-0000-000000000000')$$, '42501', null, '匿名不能按 ×');
select throws_ok($$select public.hide_welcome_post('00000000-0000-0000-0000-000000000000')$$, '42501', null, '匿名不能拿掉歡迎卡片');
reset role;

select tests.login_as(:'b');
select throws_ok($$select * from public.friend_suggestion_dismissals$$, '42501', null, 'App 讀不到按過 × 的紀錄');
select throws_ok($$select * from public.friend_request_declines$$, '42501', null, 'App 讀不到被刪除的邀請紀錄');
select throws_ok($$insert into public.friend_suggestion_dismissals (user_id, dismissed_user_id) values (auth.uid(), (select x from u))$$, '42501', null, 'App 不能直接寫按 ×');
select throws_ok($$insert into public.friend_request_declines (requester_id, target_id) values (auth.uid(), (select x from u))$$, '42501', null, 'App 不能直接寫被刪除的邀請');
select throws_ok($$insert into public.posts (id, kind, author_id, venue_user_id, visibility, published_at) values ('019a9f00-0000-7000-8000-0000000000ee', 'member_joined', auth.uid(), auth.uid(), 'friends', now())$$, '42501', null, 'App 不能直接建立歡迎卡片');
select tests.logout();

---------------------------------------------------------------------------
-- 歡迎卡片：註冊時建立
---------------------------------------------------------------------------
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select lives_ok(format('select public.complete_google_signup(%L, %L)', (select token from inv_n), '小明'), 'N 用邀請連結註冊');
select tests.logout();
select tests.login_as('019a9f00-0000-7000-8000-0000000000a3');
select lives_ok(format('select public.complete_google_signup(%L, %L)', (select token from inv_m), '阿三'), 'M 用不加好友的邀請註冊');
select tests.logout();

select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, '只有加好友的邀請建立歡迎卡片');
select is((select author_id from public.posts where kind = 'member_joined'), '019a9f00-0000-7000-8000-0000000000a1'::uuid, '作者是新朋友');
select is((select id from public.posts where kind = 'member_joined'), '019a9f00-0000-7000-8000-0000000000a1'::uuid, 'ID 是新朋友的使用者 ID');
select is((select venue_user_id from public.posts where kind = 'member_joined'), :'i'::uuid, '場地是邀請者');
select is((select visibility from public.posts where kind = 'member_joined'), 'friends', '朋友可見');
select is((select count(*)::int from public.posts where id = '019a9f00-0000-7000-8000-0000000000a3'), 0, '邀請沒有要成為好友就不建卡片');

-- 已經有帳號的人點邀請連結加好友：沒有歡迎卡片
select tests.login_as(:'x');
select is((select public.befriend_via_invite((select token from inv_x))), 'befriended', 'X 已有帳號，點邀請連結加好友');
select tests.logout();
select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, '已有帳號的人加好友不建歡迎卡片');
delete from public.friendships where user_low_id = least(:'x'::uuid, :'i'::uuid) and user_high_id = greatest(:'x'::uuid, :'i'::uuid);

---------------------------------------------------------------------------
-- 歡迎卡片：誰看得到
---------------------------------------------------------------------------
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, '新朋友自己看得到');
select tests.login_as(:'i');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, '邀請者看得到');
select tests.login_as(:'b');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, '邀請者的朋友看得到');
select tests.login_as(:'x');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, '陌生人看不到');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a3');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, '沒有成為好友的新朋友看不到（M 不是邀請者的朋友）');
select tests.login_as(:'k');
select lives_ok($$select public.block_user('019a9f00-0000-7000-8000-0000000000a1')$$, 'K 封鎖新朋友 N');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, '和新朋友有封鎖的朋友看不到');
select tests.logout();

---------------------------------------------------------------------------
-- 歡迎卡片：動態
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 1, 'B 的動態有歡迎卡片');
select is((select author_name from public.feed_page() where kind = 'member_joined'), '小明', '卡片的作者是新朋友');
select is((select member_joined ->> 'inviter_name' from public.feed_page() where kind = 'member_joined'), 'i', '帶邀請者的暱稱');
select is((select member_joined ->> 'inviter_id' from public.feed_page() where kind = 'member_joined'), :'i', '帶邀請者的 ID');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'none', '還不是好友：relation 是 none（卡片上有「加好友」）');
select is((select cook from public.feed_page() where kind = 'member_joined'), null, '歡迎卡片沒有紀錄欄位');
select tests.login_as(:'i');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'friend', '邀請者和新朋友已經是好友');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'self', '新朋友自己的動態也有這張卡');
select tests.login_as(:'x');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 0, '陌生人的動態沒有');
select tests.login_as(:'k');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 0, '封鎖的人的動態沒有');
select tests.logout();

-- 任一方關掉開關：卡片不再顯示「你也認識他嗎？／加好友」（relation 變 unavailable）
select tests.login_as(:'b');
select lives_ok($$update public.user_settings set show_suggestions = false where user_id = auth.uid()$$, 'B 關掉「顯示可能認識的人」');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'unavailable', 'B 的卡片沒有加好友提示');
select lives_ok($$update public.user_settings set show_suggestions = true where user_id = auth.uid()$$, 'B 再打開');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'none', '提示回來了');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select lives_ok($$update public.user_settings set suggest_me = false where user_id = auth.uid()$$, '新朋友 N 關掉「讓人找到我」');
select tests.login_as(:'b');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'unavailable', 'B 看 N 的卡片：沒有加好友提示');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 1, '卡片本身還在，還是可以留言和反應');
select tests.logout();
update public.user_settings set suggest_me = true where user_id = '019a9f00-0000-7000-8000-0000000000a1';

---------------------------------------------------------------------------
-- 直接送好友邀請
---------------------------------------------------------------------------
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select my_friend_code as n_link from public.my_friend_code() as my_friend_code \gset
select tests.login_as(:'x');
select my_friend_code as x_link from public.my_friend_code() as my_friend_code \gset
select tests.login_as(:'c');
select my_friend_code as c_link from public.my_friend_code() as my_friend_code \gset

select tests.login_as(:'b');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'requested', 'B 對朋友的朋友 N 送出好友邀請');
select is((select via from public.friendships where requested_by = :'b' and status = 'pending'), 'suggestion', '來源是 suggestion');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'already_requested', '重複送回 already_requested');
select is((select public.send_friend_request(:'x')), 'invalid', '不是朋友的朋友送不出去');
select is((select public.send_friend_request(:'b')), 'self', '自己');
select is((select public.send_friend_request(:'i')), 'already_friends', '已經是好友');
select is((select public.send_friend_request('00000000-0000-0000-0000-000000000000')), 'invalid', '不存在的人');
select is((select public.send_friend_request(null)), 'invalid', '沒給人');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'pending_sent', '卡片：已送出');
select tests.login_as(:'k');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'invalid', '有封鎖的人送不出去');
select tests.login_as(:'x');
select is((select public.send_friend_request(:'c')), 'invalid', 'X 不是 C 的朋友的朋友');
select tests.logout();

select is((select count(*)::int from public.notifications where user_id = '019a9f00-0000-7000-8000-0000000000a1' and type = 'friend_request'), 1, '通知了對方');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'self', 'N 看自己的卡片仍是 self');
select is((select count(*)::int from public.my_friend_requests()), 1, 'N 收到邀請');
select tests.logout();

-- 對方刪除邀請：記一筆，30 天內再送不通知、不建立
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is((select public.respond_friend_request((select friendship_id from public.my_friend_requests()), false)), 'declined', 'N 刪除 B 的邀請');
select tests.logout();
select is((select count(*)::int from public.friend_request_declines where requester_id = :'b' and target_id = '019a9f00-0000-7000-8000-0000000000a1'), 1, '記下被刪除的邀請');
delete from public.notifications where user_id = '019a9f00-0000-7000-8000-0000000000a1';
select tests.login_as(:'b');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'requested', '30 天內再送：畫面照常顯示已送出');
select tests.logout();
select is((select count(*)::int from public.friendships where requested_by = :'b' and status = 'pending'), 0, '但沒有建立邀請');
select is((select count(*)::int from public.notifications where user_id = '019a9f00-0000-7000-8000-0000000000a1'), 0, '也沒有通知對方');

-- 好友代號不受這個限制
select tests.login_as(:'b');
select is((select public.send_friend_request_by_code(:'n_link')), 'requested', '好友代號照樣送得出去');
select tests.logout();
select is((select via from public.friendships where requested_by = :'b' and status = 'pending'), 'friend_code', '來源是好友代號');

-- 30 天以前被刪除的不算
update public.friend_request_declines set declined_at = now() - interval '31 days';
delete from public.friendships where requested_by = :'b' and status = 'pending';
select tests.login_as(:'b');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'requested', '超過 30 天可以再送');
select tests.logout();
select is((select count(*)::int from public.friendships where requested_by = :'b' and status = 'pending'), 1, '這次真的建立了');

-- 好友代號的邀請被刪除：不記一筆
select tests.login_as(:'x');
select is((select public.send_friend_request_by_code(:'c_link')), 'requested', 'X 用好友代號邀請 C');
select tests.login_as(:'c');
select is((select public.respond_friend_request((select friendship_id from public.my_friend_requests()), false)), 'declined', 'C 刪除');
select tests.logout();
select is((select count(*)::int from public.friend_request_declines where requester_id = :'x'), 0, '好友代號的邀請被刪除不記錄');

-- 對方已經邀請過我：直接成為好友
select tests.login_as(:'c');
select is((select public.send_friend_request('019a9f00-0000-7000-8000-0000000000a1')), 'requested', 'C 送給 N');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is((select public.send_friend_request(:'c')), 'befriended', 'N 也送給 C：直接成為好友');
select tests.logout();
select is((select status from public.friendships where user_low_id = least(:'c'::uuid, '019a9f00-0000-7000-8000-0000000000a1') and user_high_id = greatest(:'c'::uuid, '019a9f00-0000-7000-8000-0000000000a1')), 'accepted', '已接受');

---------------------------------------------------------------------------
-- 歡迎卡片：新朋友拿掉
---------------------------------------------------------------------------
insert into public.comments (id, post_id, user_id, text) values (private.uuid_v7(), '019a9f00-0000-7000-8000-0000000000a1', :'b', '歡迎');
insert into public.reactions (user_id, post_id, kind) values (:'b', '019a9f00-0000-7000-8000-0000000000a1', 'warm');
insert into public.notifications (user_id, type, actor_ids, post_id) values ('019a9f00-0000-7000-8000-0000000000a1', 'comment', array[:'b']::uuid[], '019a9f00-0000-7000-8000-0000000000a1');

select tests.login_as(:'b');
select is(tests.error_of($$select public.hide_welcome_post('019a9f00-0000-7000-8000-0000000000a1')$$), 'P0002: not_found', '別人不能拿掉');
select tests.login_as(:'i');
select is(tests.error_of($$select public.hide_welcome_post('019a9f00-0000-7000-8000-0000000000a1')$$), 'P0002: not_found', '邀請者也不能拿掉');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a1');
select is(tests.error_of($$select public.hide_welcome_post(private.uuid_v7())$$), 'P0002: not_found', '不存在的回 not_found');
select lives_ok($$select public.hide_welcome_post('019a9f00-0000-7000-8000-0000000000a1')$$, '新朋友自己拿掉');
select tests.logout();
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, '卡片刪掉了');
select is((select count(*)::int from public.comments where post_id = '019a9f00-0000-7000-8000-0000000000a1'), 0, '留言跟著刪');
select is((select count(*)::int from public.reactions where post_id = '019a9f00-0000-7000-8000-0000000000a1'), 0, '反應跟著刪');
select is((select count(*)::int from public.notifications where post_id = '019a9f00-0000-7000-8000-0000000000a1'), 0, '通知跟著刪');

---------------------------------------------------------------------------
-- 歡迎卡片：和邀請者有封鎖、刪除帳號
---------------------------------------------------------------------------
select tests.login_as('019a9f00-0000-7000-8000-0000000000a2');
select lives_ok(format('select public.complete_google_signup(%L, %L)', (select token from inv_n2), '小華'), 'N2 註冊');
select tests.logout();
select is((select count(*)::int from public.posts where id = '019a9f00-0000-7000-8000-0000000000a2'), 1, 'N2 的歡迎卡片');
select tests.login_as('019a9f00-0000-7000-8000-0000000000a2');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 1, 'N2 自己看得到');
select public.block_user(:'i');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, 'N2 封鎖邀請者之後，自己也看不到');
select tests.login_as(:'i');
select is((select count(*)::int from public.posts where kind = 'member_joined'), 0, '邀請者也看不到');
select tests.login_as(:'b');
select is((select count(*)::int from public.posts where id = '019a9f00-0000-7000-8000-0000000000a2'), 1, '邀請者的朋友 B 沒有封鎖任何一方，照常看得到');
select tests.logout();

delete from auth.users where id = '019a9f00-0000-7000-8000-0000000000a2';
select is((select count(*)::int from public.posts where id = '019a9f00-0000-7000-8000-0000000000a2'), 0, '新朋友刪除帳號：歡迎卡片一起刪除');

---------------------------------------------------------------------------
-- 可能認識的人（滿 5 位好友的人：至少 2 位共同好友；好友還少的見 121_find_friends.sql）
---------------------------------------------------------------------------
-- S 的好友 F1、F2、F3，加上兩位湊滿 5 位；候選：P（三位共同好友）、Q（兩位）、OLD（兩位、30 天前被拒絕過）；R 只有一位共同好友，不列
-- 排除（都有兩位共同好友，只因為各自的原因被排除）：PEND（有還沒確認的邀請）、BLK（S 封鎖）、DIS（按過 ×）、DEC（30 天內被拒絕）、SUSP（停用）；F1、F2 互相是好友
select tests.create_user('f1@zhusha.test') as f1 \gset
select tests.create_user('f2@zhusha.test') as f2 \gset
select tests.create_user('f3@zhusha.test') as f3 \gset
select tests.create_user('p@zhusha.test') as p \gset
select tests.create_user('q@zhusha.test') as q \gset
select tests.create_user('r@zhusha.test') as r \gset
select tests.create_user('old@zhusha.test') as old \gset
select tests.create_user('pend@zhusha.test') as pend \gset
select tests.create_user('blk@zhusha.test') as blk \gset
select tests.create_user('dis@zhusha.test') as dis \gset
select tests.create_user('dec@zhusha.test') as dec \gset
select tests.create_user('susp@zhusha.test') as susp \gset
create temp table v as select :'f1'::uuid as f1, :'f2'::uuid as f2, :'f3'::uuid as f3, :'p'::uuid as p, :'q'::uuid as q, :'r'::uuid as r,
  :'old'::uuid as old, :'pend'::uuid as pend, :'blk'::uuid as blk, :'dis'::uuid as dis, :'dec'::uuid as dec, :'susp'::uuid as susp;
grant select on v to public;

select pg_temp.befriend(:'s', :'f1');
select pg_temp.befriend(:'s', :'f2');
select pg_temp.befriend(:'s', :'f3');
select pg_temp.befriend(:'s', tests.create_user('f4@zhusha.test'));
select pg_temp.befriend(:'s', tests.create_user('f5@zhusha.test'));
select pg_temp.befriend(:'f1', :'p');
select pg_temp.befriend(:'f2', :'p');
select pg_temp.befriend(:'f3', :'p');
select pg_temp.befriend(:'f1', :'q');
select pg_temp.befriend(:'f2', :'q');
select pg_temp.befriend(:'f1', :'r');
select pg_temp.befriend(:'f1', :'old');
select pg_temp.befriend(:'f2', :'old');
select pg_temp.befriend(:'f1', :'pend');
select pg_temp.befriend(:'f2', :'pend');
select pg_temp.befriend(:'f1', :'blk');
select pg_temp.befriend(:'f2', :'blk');
select pg_temp.befriend(:'f1', :'dis');
select pg_temp.befriend(:'f2', :'dis');
select pg_temp.befriend(:'f1', :'dec');
select pg_temp.befriend(:'f2', :'dec');
select pg_temp.befriend(:'f1', :'susp');
select pg_temp.befriend(:'f2', :'susp');
select pg_temp.befriend(:'f1', :'f2');  -- S 的朋友之間互相是好友：不會列成候選
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via)
  values (least(:'s'::uuid, :'pend'::uuid), greatest(:'s'::uuid, :'pend'::uuid), 'pending', :'pend', 'friend_code');
insert into public.friend_request_declines (requester_id, target_id, declined_at) values
  (:'s', :'dec', now() - interval '5 days'),
  (:'s', :'old', now() - interval '31 days');
update public.user_profiles set status = 'suspended' where user_id = :'susp';

select tests.login_as(:'s');
select public.block_user(:'blk');
select public.dismiss_friend_suggestion(:'dis');
select lives_ok($$select public.dismiss_friend_suggestion((select dis from v))$$, '重複按 × 不會出錯');
select lives_ok($$select public.dismiss_friend_suggestion('00000000-0000-0000-0000-000000000000')$$, '按不存在的人不會出錯');
select lives_ok($$select public.dismiss_friend_suggestion((select s from u))$$, '按自己不會出錯');
select is((select array_agg(user_id order by user_id) from public.friend_suggestions()), (select array_agg(x order by x) from (values (:'p'::uuid), (:'q'::uuid), (:'old'::uuid)) t(x)),
  '只列 P、Q、OLD：不列只有一位共同好友、好友、待確認、封鎖、按過 ×、30 天內被拒絕、停用的人');
select is((select user_id from public.friend_suggestions() limit 1), :'p'::uuid, '共同好友多的在前');
select is((select cardinality(mutual_names) from public.friend_suggestions() where user_id = :'p'), 2, '最多列兩位共同好友的名字');
select is((select more_mutuals from public.friend_suggestions() where user_id = :'p'), true, '三位共同好友：還有更多');
select is((select more_mutuals from public.friend_suggestions() where user_id = :'q'), false, '兩位共同好友：沒有更多');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'r'), 0, 'R 只有一位共同好友：不列');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'r') + (select count(*)::int from public.friend_suggestions() where user_id = :'f1'), 0, '朋友本人也不會列');
select is((select display_name from public.friend_suggestions() where user_id = :'p'), 'p', '帶暱稱');
select tests.login_as(:'x');
select is((select count(*)::int from public.friend_suggestions()), 0, '沒有朋友的人沒有候選');
select tests.login_as(:'dis');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'s'), 1, '按 × 只影響按的人：對方的清單照常有 S');
select tests.logout();
select is((select count(*)::int from public.friend_suggestion_dismissals where user_id = :'s'), 1, '重複按只記一筆');

-- 超過 30 天的拒絕不算：OLD 可以送
select tests.login_as(:'s');
select is((select public.send_friend_request(:'old')), 'requested', '超過 30 天被拒絕過的人可以再送');
select tests.logout();
select is((select count(*)::int from public.friendships where requested_by = :'s' and via = 'suggestion'), 1, 'OLD 的邀請建立了');
select tests.login_as(:'s');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'old'), 0, '送出之後不再列');
select tests.logout();

---------------------------------------------------------------------------
-- 兩個開關：讓人找到我（suggest_me）、顯示可能認識的人給我（show_suggestions）
---------------------------------------------------------------------------
select tests.login_as(:'s');
select is((select suggest_me and show_suggestions from public.user_settings where user_id = auth.uid()), true, '兩個開關預設都開');
with upd as (update public.user_settings set suggest_me = false where user_id = (select q from v) returning 1)
  select is((select count(*)::int from upd), 0, '不能改別人的開關');
select tests.logout();

-- P 關掉「讓人找到我」
select tests.login_as(:'p');
select lives_ok($$update public.user_settings set suggest_me = false where user_id = auth.uid()$$, 'P 關掉「讓人找到我」');
select my_friend_code as p_link from public.my_friend_code() as my_friend_code \gset
select tests.login_as(:'s');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'p'), 0, 'P 不再出現在 S 的可能認識的人');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'q'), 1, 'Q 不受影響');
select is((select public.send_friend_request(:'p')), 'requested', 'S 直接送給 P：畫面照常顯示已送出');
select tests.logout();
select is((select count(*)::int from public.friendships where user_low_id = least(:'s'::uuid, :'p'::uuid) and user_high_id = greatest(:'s'::uuid, :'p'::uuid)), 0, '但沒有建立邀請');
select is((select count(*)::int from public.notifications where user_id = :'p' and type = 'friend_request'), 0, '也沒有通知 P');
select tests.login_as(:'s');
select is((select public.send_friend_request(:'x')), 'invalid', '不是朋友的朋友照樣是 invalid：不會因為開關洩漏誰存在');
select is((select public.send_friend_request_by_code(:'p_link')), 'requested', '好友代號不受影響');
select tests.logout();
select is((select count(*)::int from public.friendships where user_low_id = least(:'s'::uuid, :'p'::uuid) and user_high_id = greatest(:'s'::uuid, :'p'::uuid) and via = 'friend_code'), 1, '用 P 給的代號成功送出');
delete from public.friendships where user_low_id = least(:'s'::uuid, :'p'::uuid) and user_high_id = greatest(:'s'::uuid, :'p'::uuid);
select tests.login_as(:'p');
select lives_ok($$update public.user_settings set suggest_me = true where user_id = auth.uid()$$, 'P 再打開');
select tests.login_as(:'s');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'p'), 1, 'P 又出現了');

-- S 關掉「顯示可能認識的人」
select lives_ok($$update public.user_settings set show_suggestions = false where user_id = auth.uid()$$, 'S 關掉「顯示可能認識的人」');
select is((select count(*)::int from public.friend_suggestions()), 0, '清單是空的');
select tests.login_as(:'p');
select is((select count(*)::int from public.friend_suggestions() where user_id = :'s'), 1, '但別人的清單照常有 S：兩個開關各管各的');
select tests.login_as(:'s');
select lives_ok($$update public.user_settings set show_suggestions = true where user_id = auth.uid()$$, 'S 再打開');
select isnt((select count(*)::int from public.friend_suggestions()), 0, '清單回來了');
select tests.logout();

---------------------------------------------------------------------------
-- 最多 10 位、同時最多 20 個還沒確認的邀請
---------------------------------------------------------------------------
select tests.create_user('w@zhusha.test') as w \gset
select tests.create_user('h@zhusha.test') as h \gset
select tests.create_user('h2@zhusha.test') as h2 \gset
create temp table t as select g, tests.create_user('t' || g || '@zhusha.test') as id from generate_series(1, 22) g;
grant select on t to public;
select pg_temp.befriend(:'w', :'h');
select pg_temp.befriend(:'w', :'h2');
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'h'::uuid, id), greatest(:'h'::uuid, id), 'accepted', :'h', 'invite', now() from t;
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  select least(:'h2'::uuid, id), greatest(:'h2'::uuid, id), 'accepted', :'h2', 'invite', now() from t;

select tests.login_as(:'w');
select is((select count(*)::int from public.friend_suggestions()), 10, '可能認識的人最多 10 位');
select is((select count(*)::int from public.friendships where requested_by = :'w' and status = 'pending'), 0, '還沒送出任何邀請');
select lives_ok($$select public.send_friend_request(id) from t where g <= 20$$, '送出 20 個邀請');
select is((select count(*)::int from public.friendships where requested_by = :'w' and status = 'pending'), 20, '同時 20 個還沒確認');
select is((select public.send_friend_request(id) from t where g = 21), 'too_many_pending', '第 21 個回 too_many_pending');
select is((select count(*)::int from public.friendships where requested_by = :'w' and status = 'pending'), 20, '沒有建立第 21 個');
select is((select public.send_friend_request(id) from t where g = 1), 'already_requested', '已經送出的還是回 already_requested');
select tests.login_as((select id from t where g = 1));
select is((select public.respond_friend_request((select friendship_id from public.my_friend_requests()), true)), 'accepted', '對方確認一個');
select tests.login_as(:'w');
select is((select public.send_friend_request(id) from t where g = 21), 'requested', '名額空出來就能再送');
select tests.logout();

select * from finish();
rollback;
