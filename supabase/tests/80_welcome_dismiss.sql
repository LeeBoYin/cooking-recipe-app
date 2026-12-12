-- 2-44 歡迎卡片的「不認識」：和「可能認識的人」的 × 共用名單。
--   按過不認識的新朋友：歡迎卡片不出現在動態、單一動態頁照樣看得到但不問「你也認識他嗎？」；
--   只影響按的人；post_card 也照兩個開關判斷；共用的關係函式不開放
begin;
select plan(17);

select tests.create_user('i@zhusha.test') as i \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset

create temp table u as select :'i'::uuid as i, :'b'::uuid as b, :'c'::uuid as c;
grant select on u to public;

create function pg_temp.befriend(p_x uuid, p_y uuid) returns void language sql as $$
  insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
  values (least(p_x, p_y), greatest(p_x, p_y), 'accepted', p_x, 'invite', now());
$$;

-- 邀請者 I 的朋友：B、C
select pg_temp.befriend(:'i', :'b');
select pg_temp.befriend(:'i', :'c');

-- 新朋友 N 用邀請連結註冊（Google 登入的帳號）
insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', '019a9f00-0000-7000-8000-0000000000b1', 'authenticated', 'authenticated', 'n@zhusha.test', now(), '{"provider":"google","providers":["google"]}', '{}', now(), now());
create temp table inv_n as select * from public.create_invite(private.uuid_v7(), null, 'free', true, (select i from u));
grant select on inv_n to public;
select tests.login_as('019a9f00-0000-7000-8000-0000000000b1');
select lives_ok(format('select public.complete_google_signup(%L, %L)', (select token from inv_n), '小明'), 'N 用邀請連結註冊');
select tests.logout();

---------------------------------------------------------------------------
-- 按之前：動態和單一動態頁都問「你也認識他嗎？」
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 1, 'B 的動態有歡迎卡片');
select is((select member_joined ->> 'relation' from public.post_card('019a9f00-0000-7000-8000-0000000000b1')), 'none', '單一動態頁：relation 是 none');

-- post_card 也照開關判斷
select lives_ok($$update public.user_settings set show_suggestions = false where user_id = auth.uid()$$, 'B 關掉「顯示可能認識的人」');
select is((select member_joined ->> 'relation' from public.post_card('019a9f00-0000-7000-8000-0000000000b1')), 'unavailable', '單一動態頁：關掉開關就不問');
select lives_ok($$update public.user_settings set show_suggestions = true where user_id = auth.uid()$$, 'B 再打開');

---------------------------------------------------------------------------
-- 按不認識
---------------------------------------------------------------------------
select lives_ok($$select public.dismiss_friend_suggestion('019a9f00-0000-7000-8000-0000000000b1')$$, 'B 在歡迎卡片按不認識 N');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 0, 'B 的動態不再有 N 的歡迎卡片');
select is((select count(*)::int from public.post_card('019a9f00-0000-7000-8000-0000000000b1')), 1, '單一動態頁照樣看得到');
select is((select member_joined ->> 'relation' from public.post_card('019a9f00-0000-7000-8000-0000000000b1')), 'unavailable', '單一動態頁不再問「你也認識他嗎？」');
select is((select count(*)::int from public.friend_suggestions() where user_id = '019a9f00-0000-7000-8000-0000000000b1'), 0, '可能認識的人也不列 N');

-- 對方先送了邀請：關係照邀請顯示（× 不會變成拒絕）
select tests.login_as('019a9f00-0000-7000-8000-0000000000b1');
select is((select public.send_friend_request(:'b')), 'requested', 'N 送好友邀請給 B');
select tests.login_as(:'b');
select is((select member_joined ->> 'relation' from public.post_card('019a9f00-0000-7000-8000-0000000000b1')), 'pending_received', '有邀請時照邀請顯示');

---------------------------------------------------------------------------
-- 只影響按的人
---------------------------------------------------------------------------
select tests.login_as(:'c');
select is((select count(*)::int from public.feed_page() where kind = 'member_joined'), 1, 'C 的動態還有這張卡片');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'none', 'C 還是會被問');
select tests.login_as('019a9f00-0000-7000-8000-0000000000b1');
select is((select member_joined ->> 'relation' from public.feed_page() where kind = 'member_joined'), 'self', 'N 自己的動態還有這張卡片');
select tests.logout();

select is(has_function_privilege('authenticated', 'private.welcome_relation(uuid, uuid)', 'execute'), false, '關係函式不開放');

select * from finish();
rollback;
