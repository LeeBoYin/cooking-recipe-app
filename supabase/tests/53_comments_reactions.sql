-- 2-06 留言與反應：add_comment、delete_comment、toggle_reaction、post_social、留言通知
-- A 起頭；好友 A–B、A–C（B、C 互相不認識）；D 誰都不認識。
begin;
select plan(73);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as ca2 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as m1 \gset
select private.uuid_v7() as m2 \gset
select private.uuid_v7() as m3 \gset
select private.uuid_v7() as m4 \gset
select private.uuid_v7() as m5 \gset
select private.uuid_v7() as m6 \gset
select private.uuid_v7() as m7 \gset
select private.uuid_v7() as m8 \gset
select private.uuid_v7() as m9 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days'),
  (:'ca2', :'a', :'va', 'A的私房菜', '2026-11-21', 'published', 'private', now() - interval '2 days');
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w1', :'a', '薑母鴨', true);
-- 歡迎卡片：作者 B、邀請者 A
select private.create_welcome_post(:'b', :'a');

---------------------------------------------------------------------------
-- 留言
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select text from public.add_comment(:'m1', :'ca', '  看起來好好吃  ')), '看起來好好吃', '朋友可以留言（去空白）');
select is((select user_id from public.comments where id = :'m1'), :'b'::uuid, '留言的人是自己');
select is((select id from public.add_comment(:'m1', :'ca', '重送')), :'m1'::uuid, '重送同一個 ID 直接回傳');
select is((select text from public.comments where id = :'m1'), '看起來好好吃', '重送不改內容');
select throws_ok(format($$select public.add_comment('%s', '%s', '   ')$$, private.uuid_v7(), :'ca'), '23514', null, '空白留言被擋');
select throws_ok(format($$select public.add_comment('%s', '%s', repeat('字', 501))$$, private.uuid_v7(), :'ca'), '22001', null, '留言超過 500 字');
select throws_ok(format($$select public.add_comment('%s', '%s', 'x')$$, private.uuid_v7(), :'ca2'), 'P0002', 'post_not_found', '看不到的動態（私人）不能留言');
select throws_ok(format($$select public.add_comment('%s', '%s', 'x')$$, private.uuid_v7(), private.uuid_v7()), 'P0002', 'post_not_found', '不存在的動態');
select throws_ok(format($$insert into public.comments (id, post_id, user_id, text) values ('%s', '%s', '%s', 'x')$$, private.uuid_v7(), :'ca', :'b'), '42501', null, '不能直接寫留言表');
select tests.logout();

select tests.login_as(:'d');
select throws_ok(format($$select public.add_comment('%s', '%s', '我也要')$$, private.uuid_v7(), :'ca'), 'P0002', 'post_not_found', '陌生人不能留言');
select is((select count(*)::int from public.comments), 0, '陌生人讀不到留言');
select tests.logout();

-- 回覆：只有一層、在同一則
select tests.login_as(:'a');
select is((select parent_comment_id from public.add_comment(:'m2', :'ca', '謝謝！', :'m1')), :'m1'::uuid, '作者可以回覆');
select throws_ok(format($$select public.add_comment('%s', '%s', '再回', '%s')$$, private.uuid_v7(), :'ca', :'m2'), '23514', 'comment_reply_invalid', '回覆不能再被回覆');
select tests.logout();
select tests.login_as(:'c');
select is((select count(*)::int from public.comments where post_id = :'ca'), 2, '朋友 C 看得到同一則動態的留言');
select is((select text from public.add_comment(:'m3', :'ca', '好吃')), '好吃', 'C 也留言');
select throws_ok(format($$select public.add_comment('%s', '%s', '回到別則', '%s')$$, private.uuid_v7(), :'w1', :'m3'), '23514', 'comment_reply_invalid', '回覆的上層要在同一則動態');
select tests.logout();

---------------------------------------------------------------------------
-- 通知
---------------------------------------------------------------------------
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment' and post_id = :'ca'), 1, '留言通知動態的作者，同一則合併');
select is((select actor_count from public.notifications where user_id = :'a' and type = 'comment'), 2, '合併後有兩位');
select is((select item_count from public.notifications where user_id = :'a' and type = 'comment'), 2, '合併後兩則留言');
select is((select actor_ids[1] from public.notifications where user_id = :'a' and type = 'comment'), :'c'::uuid, '最近的在前');
select is((select count(*)::int from public.notifications where user_id = :'b' and type = 'comment_reply'), 1, '回覆通知被回覆的人');
select is((select count(*)::int from public.notifications where user_id = :'b' and type = 'comment'), 0, '回覆不當成留言通知');
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment_reply'), 0, '沒有人回覆 A');

-- 已讀之後、或超過合併時間：另開一則
update public.notifications set read_at = now() where user_id = :'a' and type = 'comment';
select tests.login_as(:'b');
select is((select text from public.add_comment(:'m4', :'ca', '又一則')), '又一則', 'B 又留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment'), 2, '已讀之後的留言另開一則通知');
update public.notifications set updated_at = now() - interval '2 hours'
  where user_id = :'a' and type = 'comment' and read_at is null;
select tests.login_as(:'c');
select is((select text from public.add_comment(:'m5', :'ca', '超過合併時間')), '超過合併時間', 'C 再留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment'), 3, '超過合併時間另開一則');

-- 自己在自己的動態留言不通知自己
select tests.login_as(:'a');
select is((select text from public.add_comment(:'m6', :'ca', '自己補一句')), '自己補一句', '作者自己留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment'), 3, '自己留言不通知自己');

---------------------------------------------------------------------------
-- 刪除留言
---------------------------------------------------------------------------
select tests.login_as(:'c');
select throws_ok(format($$select public.delete_comment('%s')$$, :'m1'), '42501', 'comment_forbidden', '別人的留言（我不是作者）不能刪');
select lives_ok(format($$select public.delete_comment('%s')$$, :'m3'), '留言的人刪自己的');
select tests.logout();
select is((select deleted_by from public.comments where id = :'m3'), 'commenter', '記錄是留言的人刪的');

select tests.login_as(:'d');
select throws_ok(format($$select public.delete_comment('%s')$$, :'m1'), 'P0002', 'comment_not_found', '看不到的人刪不了');
select tests.logout();

select tests.login_as(:'a');
select lives_ok(format($$select public.delete_comment('%s')$$, :'m5'), '動態的作者刪別人的留言');
select lives_ok(format($$select public.delete_comment('%s')$$, :'m5'), '重複刪除不出錯');
select lives_ok(format($$select public.delete_comment('%s')$$, :'m6'), '作者刪自己的留言');
select tests.logout();
select is((select deleted_by from public.comments where id = :'m5'), 'post_author', '記錄是作者刪的');
select is((select deleted_by from public.comments where id = :'m6'), 'commenter', '自己的留言記成留言的人刪的');

select tests.login_as(:'b');
select is((select count(*)::int from public.comments where id in (:'m3', :'m5', :'m6')), 0, '刪除的留言讀不到');
select throws_ok(format($$select public.add_comment('%s', '%s', '回覆已刪除的', '%s')$$, private.uuid_v7(), :'ca', :'m3'), '23514', 'comment_reply_invalid', '不能回覆已刪除的留言');
select is((select text from public.add_comment(:'m7', :'ca', '追問', :'m1')), '追問', 'B 追問自己的留言');
select tests.logout();
-- 刪除的留言有回覆時，回覆還在，畫面靠 parent_comment_id 顯示「這則留言已刪除」
select tests.login_as(:'a');
select lives_ok(format($$select public.delete_comment('%s')$$, :'m1'), '作者刪掉有回覆的留言');
select is((select count(*)::int from public.comments where parent_comment_id = :'m1'), 2, '回覆還在');
select is((select count(*)::int from public.comments where id = :'m1'), 0, '上層讀不到');
select tests.logout();

---------------------------------------------------------------------------
-- 反應
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is(public.toggle_reaction(:'ca', 'yummy'), true, '按好好吃');
select is(public.toggle_reaction(:'ca', 'yummy'), false, '再按一次取消');
select is(public.toggle_reaction(:'ca', 'yummy'), true, '又按');
select is(public.toggle_reaction(:'ca', 'fire'), true, '同一則可以按不同種');
select is((select count(*)::int from public.reactions where user_id = :'b' and post_id = :'ca'), 2, '每種最多一個');
select throws_ok(format($$select public.toggle_reaction('%s', 'nope')$$, :'ca'), '23514', null, '不在清單裡的反應被擋');
select throws_ok(format($$select public.toggle_reaction('%s', 'yummy')$$, :'ca2'), 'P0002', 'post_not_found', '看不到的動態不能按');
select throws_ok(format($$insert into public.reactions (user_id, post_id, kind) values ('%s', '%s', 'love')$$, :'b', :'ca'), '42501', null, '不能直接寫反應表');
select tests.logout();

select tests.login_as(:'c');
select is(public.toggle_reaction(:'ca', 'yummy'), true, 'C 也按好好吃');
select tests.logout();
select tests.login_as(:'d');
select throws_ok(format($$select public.toggle_reaction('%s', 'yummy')$$, :'ca'), 'P0002', 'post_not_found', '陌生人不能按');
select is((select count(*)::int from public.reactions), 0, '陌生人讀不到反應');
select tests.logout();

-- 想做與歡迎卡片都能留言與按反應
select tests.login_as(:'b');
select is(public.toggle_reaction(:'w1', 'drooling'), true, '分享的想做可以按反應');
select is((select text from public.add_comment(:'m8', :'w1', '我也想吃')), '我也想吃', '分享的想做可以留言');
select is(public.toggle_reaction(:'b', 'hug'), true, '自己的歡迎卡片可以按反應');
select tests.logout();
select tests.login_as(:'d');
select throws_ok(format($$select public.toggle_reaction('%s', 'hug')$$, :'b'), 'P0002', 'post_not_found', '不是邀請者的朋友看不到歡迎卡片');
select tests.logout();
select tests.login_as(:'a');
select is((select text from public.add_comment(:'m9', :'b', '歡迎！')), '歡迎！', '邀請者在歡迎卡片留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'b' and type = 'comment' and post_id = :'b'), 1, '歡迎卡片的作者收到留言通知');

---------------------------------------------------------------------------
-- post_social
---------------------------------------------------------------------------
-- 同一個交易裡 created_at 都一樣，讓追問明確是最新的
alter table public.comments disable trigger set_timestamps;
update public.comments set created_at = now() + interval '1 minute' where id = :'m7';
alter table public.comments enable trigger set_timestamps;
select tests.login_as(:'c');
select is((select jsonb_array_length(reactions) from public.post_social(array[:'ca'::uuid])), 2, 'post_social：兩種反應');
select is((select reactions -> 0 ->> 'kind' from public.post_social(array[:'ca'::uuid])), 'yummy', '多人按的在前');
select is((select (reactions -> 0 ->> 'count')::int from public.post_social(array[:'ca'::uuid])), 2, '好好吃有兩人');
select is((select (reactions -> 0 ->> 'mine')::boolean from public.post_social(array[:'ca'::uuid])), true, '我按過');
select is((select (reactions -> 1 ->> 'mine')::boolean from public.post_social(array[:'ca'::uuid])), false, '我沒按火候');
select is((select comment_count from public.post_social(array[:'ca'::uuid])), 3, '留言數只算沒刪除的（回覆、又一則、追問）');
select is((select latest_comment ->> 'text' from public.post_social(array[:'ca'::uuid])), '追問', '最新一則留言');
select is((select count(*)::int from public.post_social(array[:'ca2'::uuid])
  where comment_count > 0 or jsonb_array_length(reactions) > 0), 0, '看不到的動態沒有資料');
select tests.logout();

---------------------------------------------------------------------------
-- 封鎖：互相看不到彼此的留言與反應
---------------------------------------------------------------------------
select tests.login_as(:'a');
select is((select count(*)::int from public.comments where user_id = :'c'), 0, 'C 的留言都刪了，A 看不到');
select public.block_user(:'c');
select is((select count(*)::int from public.reactions where user_id = :'c'), 0, '封鎖後看不到對方的反應');
select is((select (reactions -> 0 ->> 'count')::int from public.post_social(array[:'ca'::uuid])), 1, '反應數不含被封鎖的人');
select tests.logout();
select tests.login_as(:'c');
select throws_ok(format($$select public.add_comment('%s', '%s', '還在嗎')$$, private.uuid_v7(), :'ca'), 'P0002', 'post_not_found', '被封鎖的人看不到那則動態、不能留言');
select tests.logout();

select * from finish();
rollback;
