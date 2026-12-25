-- 2-34 留言的愛心、2-35 卡片上的留言：toggle_comment_reaction、comment_reactors、comment_hearts、
-- comment_reaction 通知、post_social.preview_comments
-- A 起頭；好友 A–B、A–C、A–X（B、C、X 互相不認識，所以彼此是朋友的朋友）；D 誰都不認識。
begin;
select plan(58);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('x@zhusha.test') as x \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'x'::uuid), greatest(:'a'::uuid, :'x'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as m1 \gset
select private.uuid_v7() as m2 \gset
select private.uuid_v7() as m3 \gset
select private.uuid_v7() as m4 \gset
select private.uuid_v7() as n1 \gset
select private.uuid_v7() as n2 \gset
select private.uuid_v7() as n3 \gset
select private.uuid_v7() as n4 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days');
insert into public.wishes (id, user_id, title, shared_to_feed) values (:'w1', :'a', '薑母鴨', true);

-- 紀錄底下四則留言：B、C、A、B（依時間）；想做底下三則：B、C、A
select tests.login_as(:'b');
select public.add_comment(:'m1', :'ca', 'B 的第一則');
select tests.login_as(:'c');
select public.add_comment(:'m2', :'ca', 'C 問醬油');
select tests.login_as(:'a');
select public.add_comment(:'m3', :'ca', 'A 回答');
select tests.login_as(:'b');
select public.add_comment(:'m4', :'ca', 'B 的最新一則');
select public.add_comment(:'n1', :'w1', '想做 1');
select tests.login_as(:'c');
select public.add_comment(:'n2', :'w1', '想做 2');
select tests.login_as(:'a');
select public.add_comment(:'n3', :'w1', '想做 3');
select tests.logout();
-- 同一個交易裡 created_at 都一樣：時間分開，排序才穩定
alter table public.comments disable trigger set_timestamps;
update public.comments set created_at = now() - interval '50 minutes' where id in (:'m1', :'n1');
update public.comments set created_at = now() - interval '40 minutes' where id in (:'m2', :'n2');
update public.comments set created_at = now() - interval '30 minutes' where id in (:'m3', :'n3');
update public.comments set created_at = now() - interval '20 minutes' where id = :'m4';
alter table public.comments enable trigger set_timestamps;
-- 留言本身的通知不在這裡測，清掉
delete from public.notifications;

---------------------------------------------------------------------------
-- toggle_comment_reaction
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is(public.toggle_comment_reaction(:'m2'), true, 'B 對 C 的留言按愛心');
select is(public.toggle_comment_reaction(:'m2'), false, '再按一次取消');
select is(public.toggle_comment_reaction(:'m2', 'heart'), true, '再按回來');
select is((select count(*)::int from public.comment_reactions where comment_id = :'m2'), 1, 'B 看得到自己按的一個愛心');
select throws_ok(format($$select public.toggle_comment_reaction('%s', 'like')$$, :'m2'), '23514', null, '愛心以外的種類被擋');
select tests.logout();

select is((select count(*)::int from public.notifications where user_id = :'c' and type = 'comment_reaction' and post_id = :'ca'), 1, '通知留言的人，指向那則動態');
select is((select item_count from public.notifications where user_id = :'c' and type = 'comment_reaction'), 1, '取消再按不再通知');

select tests.login_as(:'a');
select is(public.toggle_comment_reaction(:'m2'), true, 'A 也按了 C 的留言');
select is(public.toggle_comment_reaction(:'m1'), true, 'A 按了 B 的第一則');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'c' and type = 'comment_reaction'), 1, '同一則動態的愛心合併成一則通知');
select is((select actor_count from public.notifications where user_id = :'c' and type = 'comment_reaction'), 2, '合併後兩位');
select is((select actor_ids[1] from public.notifications where user_id = :'c' and type = 'comment_reaction'), :'a'::uuid, '最近的在前');

select tests.login_as(:'c');
select is(public.toggle_comment_reaction(:'m2'), true, 'C 按自己的留言');
select tests.logout();
select is((select actor_count from public.notifications where user_id = :'c' and type = 'comment_reaction'), 2, '按自己的不通知自己');

select tests.login_as(:'d');
select throws_ok(format($$select public.toggle_comment_reaction('%s')$$, :'m2'), 'P0002', 'comment_not_found', '看不到動態的人按不了');
select throws_ok(format($$select public.comment_reactors('%s')$$, :'m2'), 'P0002', 'comment_not_found', '看不到動態的人看不到名單');
select is((select count(*)::int from public.comment_reactions), 0, '看不到動態的人讀不到愛心');
select tests.logout();

-- 開關：舊版 App 只存 comment，關掉時留言的愛心也不通知
update public.user_settings set notify = '{"schemaVersion": 1, "comment": false, "comment_reply": false}' where user_id = :'b';
select tests.login_as(:'c');
select is(public.toggle_comment_reaction(:'m1'), true, 'C 按了 B 的留言');
select tests.logout();
select is((select actor_count from public.notifications where user_id = :'b' and type = 'comment_reaction'), 1, '關掉「留言與回覆」：C 沒有合併進來');
update public.user_settings set notify = '{"schemaVersion": 1, "comment": false, "comment_reply": false, "comment_reaction": true}' where user_id = :'b';
select is(private.notify_enabled(:'b', 'comment_reaction'), true, '有 comment_reaction 時照它');
select throws_ok(format($$update public.user_settings set notify = '{"schemaVersion": 1, "comment_reaction": "yes"}' where user_id = '%s'$$, :'b'),
  '23514', null, '開關要是布林值');
update public.user_settings set notify = '{"schemaVersion": 1}' where user_id = :'b';

-- 不推播：A 有推播訂閱，反應通知會排推播時間，留言的愛心不會
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
  values (:'a', 'https://push.example/a', repeat('k', 60), repeat('s', 20), 'ios');
select tests.login_as(:'b');
select is(public.toggle_comment_reaction(:'n3'), true, 'B 按了 A 的留言');
select tests.logout();
select is((select count(*)::int from public.notifications where user_id = :'a' and type = 'comment_reaction'), 1, 'A 收到通知');
select is((select push_due_at from public.notifications where user_id = :'a' and type = 'comment_reaction'), null, '留言的愛心不排推播');
delete from public.comment_reactions where comment_id = :'n3';

---------------------------------------------------------------------------
-- comment_hearts、comment_reactors
---------------------------------------------------------------------------
select tests.login_as(:'b');
select is((select count from public.comment_hearts(:'ca') where comment_id = :'m2'), 3, 'C 的留言有三個愛心（B、A、C）');
select is((select mine from public.comment_hearts(:'ca') where comment_id = :'m2'), true, '自己按過');
select is((select mine from public.comment_hearts(:'ca') where comment_id = :'m1'), false, 'B 沒按自己的第一則');
-- by_host：A 是這筆紀錄的作者
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'m2'), true, '作者按過 C 的留言');
select public.toggle_comment_reaction(:'m3');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'m3'), false, '別人按的不算作者按的');
select tests.login_as(:'a');
select public.toggle_comment_reaction(:'m3');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'m3'), false, '作者按自己的留言不算');
select public.toggle_comment_reaction(:'m3');
select public.toggle_comment_reaction(:'n1');
select is((select by_host from public.comment_hearts(:'w1') where comment_id = :'n1'), false, '想做不顯示作者按愛心');
select public.toggle_comment_reaction(:'n1');
select tests.login_as(:'b');
select public.toggle_comment_reaction(:'m3');
select is((select count(*)::int from public.comment_hearts(:'ca') where comment_id = :'m3'), 0, '取消後沒有愛心');
select is((select count(*)::int from public.comment_reactors(:'m2')), 3, '名單三個人');
select is((select level from public.comment_reactors(:'m2') where user_id = :'b'), 'self', '自己是 self');
select is((select display_name from public.comment_reactors(:'m2') where user_id = :'c'), 'c', '朋友的朋友帶名字');

---------------------------------------------------------------------------
-- post_social.preview_comments
---------------------------------------------------------------------------
-- 紀錄：m1 兩個愛心（A、C）、m2 三個（B、A、C）、m3、m4 沒有 → 最新的 m4 加上最多人按的 m2，舊的在前
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'ca'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'m2', :'m4']::uuid[], '最新一則加上最多人按的一則，舊的在前');
select is((select (s.preview_comments -> 0 ->> 'hearts')::int from public.post_social(array[:'ca'::uuid]) s), 3, '帶愛心數');
select is((select s.preview_comments -> 0 ->> 'level' from public.post_social(array[:'ca'::uuid]) s), 'named', '朋友的朋友是 named');
select is((select s.preview_comments -> 0 ->> 'display_name' from public.post_social(array[:'ca'::uuid]) s), 'c', '帶名字');
select is((select s.preview_comments -> 1 ->> 'level' from public.post_social(array[:'ca'::uuid]) s), 'self', '自己的留言是 self');
select isnt((select latest_comment from public.post_social(array[:'ca'::uuid])), null, '舊版 App 用的 latest_comment 還在');

-- 想做：都沒有愛心 → 最新兩則
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'w1'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'n2', :'n3']::uuid[], '沒有人按愛心：最新兩則');
-- n1 只有一個愛心：不到門檻
select public.toggle_comment_reaction(:'n1');
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'w1'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'n2', :'n3']::uuid[], '只有一個人按：還是最新兩則');
select tests.login_as(:'c');
select public.toggle_comment_reaction(:'n3');
select tests.login_as(:'a');
select public.toggle_comment_reaction(:'n3');
select tests.login_as(:'b');
select public.toggle_comment_reaction(:'n3');
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'w1'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'n2', :'n3']::uuid[], '最多人按的就是最新那則：補第二新的');
select tests.login_as(:'a');
select public.toggle_comment_reaction(:'n1');
select tests.login_as(:'b');
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'w1'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'n1', :'n3']::uuid[], 'n1 有兩個人按：換成 n1');
select is((select jsonb_array_length(preview_comments) from public.post_social(array[:'ca'::uuid, :'w1'::uuid]) where post_id = :'w1'), 2, '最多兩則');
select tests.logout();

-- 留言的人：X 留言之後和 A 不再是好友，對 B 來說是更遠的人；但看得到留言就看得到名字（can_see_identity，和留言面板一致）
select tests.login_as(:'x');
select public.add_comment(:'n4', :'w1', 'X 的留言');
select tests.logout();
alter table public.comments disable trigger set_timestamps;
update public.comments set created_at = now() - interval '10 minutes' where id = :'n4';
alter table public.comments enable trigger set_timestamps;
delete from public.friendships where user_low_id = least(:'a'::uuid, :'x'::uuid) and user_high_id = greatest(:'a'::uuid, :'x'::uuid);
select tests.login_as(:'b');
select is((select s.preview_comments -> 1 ->> 'level' from public.post_social(array[:'w1'::uuid]) s), 'named', '更遠的人留言：看得到留言就看得到名字');
select is((select s.preview_comments -> 1 -> 'display_name' from public.post_social(array[:'w1'::uuid]) s), '"x"'::jsonb, '帶留言的人的名字');
select tests.logout();

-- 刪掉的留言：不在預覽裡，也按不了
select tests.login_as(:'a');
select public.delete_comment(:'m4');
select tests.login_as(:'b');
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'ca'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'m2', :'m3']::uuid[], '刪掉的留言不在預覽裡');
select throws_ok(format($$select public.toggle_comment_reaction('%s')$$, :'m4'), 'P0002', 'comment_not_found', '刪掉的留言按不了');

-- 封鎖：B 封鎖 C 之後，C 的留言與 C 按的愛心都不算
select public.block_user(:'c');
select is((select array_agg((e ->> 'id')::uuid) from public.post_social(array[:'ca'::uuid]) s, jsonb_array_elements(s.preview_comments) e),
  array[:'m1', :'m3']::uuid[], '封鎖的人的留言不在預覽裡');
select is((select count from public.comment_hearts(:'ca') where comment_id = :'m1'), 1, '封鎖的人按的愛心不算');
select throws_ok(format($$select public.toggle_comment_reaction('%s')$$, :'m2'), 'P0002', 'comment_not_found', '封鎖的人的留言按不了');
select tests.logout();

-- by_host 的回覆：主人是第一層留言的人（B 的 m1），不是紀錄的作者 A
select private.uuid_v7() as rp \gset
select private.uuid_v7() as rq \gset
select tests.login_as(:'a');
select public.add_comment(:'rp', :'ca', 'A 回覆 B', :'m1');
select public.toggle_comment_reaction(:'rp');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'rp'), false, '回覆：按自己的不算');
select tests.login_as(:'b');
select public.toggle_comment_reaction(:'rp');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'rp'), true, '回覆：第一層留言的人按的才算');
select public.add_comment(:'rq', :'ca', 'B 自己接一句', :'m1');
select tests.login_as(:'a');
select public.toggle_comment_reaction(:'rq');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'rq'), false, '回覆：紀錄的作者按的不算');
select tests.login_as(:'b');
select public.delete_comment(:'m1');
select is((select by_host from public.comment_hearts(:'ca') where comment_id = :'rp'), false, '第一層留言刪掉：回覆不寫');
select is((select count from public.comment_hearts(:'ca') where comment_id = :'rp'), 2, '愛心數照算');
select tests.logout();

select * from finish();
rollback;
