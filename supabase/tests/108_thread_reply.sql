-- 2-124 回覆的通知：被回覆的人、回覆過同一串的人、動態的作者，每人最多一則
-- P 發紀錄；A、B、C、E 都是 P 的好友。A 開一串，B、C 回覆；E 和 A 互相封鎖。
begin;
select plan(30);

select tests.create_user('p@zhusha.test') as p \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('e@zhusha.test') as e \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'p'::uuid, u), greatest(:'p'::uuid, u), 'accepted', :'p', 'invite', now()
from unnest(array[:'a', :'b', :'c', :'e']::uuid[]) u;

select private.uuid_v7() as v \gset
select private.uuid_v7() as k \gset
select private.uuid_v7() as top \gset
select private.uuid_v7() as rb \gset
select private.uuid_v7() as ptop \gset
insert into public.versions (id, user_id, venue_user_id) values (:'v', :'p', :'p');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at)
  values (:'k', :'p', :'v', '紅燒肉', '2026-12-20', 'published', 'friends', now() - interval '1 day');

create function pg_temp.kinds(p_user uuid) returns text language sql as
  $$ select coalesce(string_agg(n.type || ':' || n.item_count, ',' order by n.type), '') from public.notifications n where n.user_id = p_user $$;
grant execute on function pg_temp.kinds(uuid) to public;

select tests.login_as(:'a');
select is((select text from public.add_comment(:'top', :'k', '好想吃')), '好想吃', 'A 留言');
select tests.logout();
select is(pg_temp.kinds(:'p'), 'comment:1', '留言通知作者');
delete from public.notifications;

-- B 回覆 A
select tests.login_as(:'b');
select is((select parent_comment_id from public.add_comment(:'rb', :'k', '我也是', :'top')), :'top'::uuid, 'B 回覆 A');
select tests.logout();
select is(pg_temp.kinds(:'a'), 'comment_reply:1', 'A 收到回覆通知');
select is(pg_temp.kinds(:'b'), '', '自己回覆不通知自己');
select is(pg_temp.kinds(:'p'), 'comment:1', '別人之間的回覆也通知作者');
delete from public.notifications;

-- C 也回覆 A
select tests.login_as(:'c');
select lives_ok(format($$select public.add_comment('%s', '%s', '加一', '%s')$$, private.uuid_v7(), :'k', :'top'), 'C 也回覆 A');
select tests.logout();
select is(pg_temp.kinds(:'a'), 'comment_reply:1', 'A 收到回覆通知');
select is(pg_temp.kinds(:'b'), 'thread_reply:1', 'B 回覆過這一串，也收到');
select is(pg_temp.kinds(:'c'), '', 'C 自己不收');
select is(pg_temp.kinds(:'e'), '', '沒參與的人不收');
select tests.login_as(:'b');
select is((select type || ':' || post_title from public.my_notifications()), 'thread_reply:紅燒肉', 'B 在通知中心看得到');
select tests.logout();

-- 短時間內合併；開這一串的人自己回覆，通知參與的人、不通知自己
select tests.login_as(:'a');
select lives_ok(format($$select public.add_comment('%s', '%s', '一起吃', '%s')$$, private.uuid_v7(), :'k', :'top'), 'A 在自己的串回覆');
select tests.logout();
select is(pg_temp.kinds(:'b'), 'thread_reply:2', '合併成一則');
select is(pg_temp.kinds(:'a'), 'comment_reply:1', 'A 回覆自己的串，不通知自己');
delete from public.notifications;

-- 作者回覆過這一串：只收 thread_reply，不再多一則 comment
select tests.login_as(:'p');
select lives_ok(format($$select public.add_comment('%s', '%s', '來我家', '%s')$$, private.uuid_v7(), :'k', :'top'), '作者也回覆');
select tests.logout();
delete from public.notifications;
select tests.login_as(:'c');
select lives_ok(format($$select public.add_comment('%s', '%s', '好啊', '%s')$$, private.uuid_v7(), :'k', :'top'), 'C 再回覆');
select tests.logout();
select is(pg_temp.kinds(:'p'), 'thread_reply:1', '作者每則回覆最多一則通知');
delete from public.notifications;

-- 作者開的串：是被回覆的人，只收 comment_reply
select tests.login_as(:'p');
select lives_ok(format($$select public.add_comment('%s', '%s', '還有剩')$$, :'ptop', :'k'), '作者留言');
select tests.logout();
select tests.login_as(:'c');
select lives_ok(format($$select public.add_comment('%s', '%s', '留給我', '%s')$$, private.uuid_v7(), :'k', :'ptop'), 'C 回覆作者');
select tests.logout();
select is(pg_temp.kinds(:'p'), 'comment_reply:1', '作者是被回覆的人，不重複通知');
delete from public.notifications;

-- 開關跟著「留言與回覆」：現有的設定沒有 thread_reply 這一項
update public.user_settings set notify = '{"schemaVersion": 1, "comment": false, "comment_reply": false}' where user_id = :'b';
select tests.login_as(:'c');
select lives_ok(format($$select public.add_comment('%s', '%s', '幾點', '%s')$$, private.uuid_v7(), :'k', :'top'), 'C 又回覆');
select tests.logout();
select is(pg_temp.kinds(:'b'), '', '關掉「留言與回覆」的不收');
update public.user_settings set notify = '{"schemaVersion": 1}' where user_id = :'b';

-- 回覆都刪掉的不算參與
update public.comments set deleted_at = now(), deleted_by = 'commenter' where id = :'rb';
-- E 回覆過，但和開這一串的 A 互相封鎖
insert into public.comments (id, post_id, user_id, parent_comment_id, text) values (private.uuid_v7(), :'k', :'e', :'top', '路過');
select tests.login_as(:'e');
select public.block_user(:'a');
select tests.logout();
delete from public.notifications;
select tests.login_as(:'c');
select lives_ok(format($$select public.add_comment('%s', '%s', '六點', '%s')$$, private.uuid_v7(), :'k', :'top'), 'C 再回覆一次');
select tests.logout();
select is(pg_temp.kinds(:'b'), '', '回覆都刪掉的人不收');
select is(pg_temp.kinds(:'e'), '', '和開這一串的人互相封鎖的不收');
delete from public.notifications;

-- 作者回覆自己的串
select tests.login_as(:'p');
select lives_ok(format($$select public.add_comment('%s', '%s', '先到先吃', '%s')$$, private.uuid_v7(), :'k', :'ptop'), '作者回覆自己的串');
select tests.logout();
select is(pg_temp.kinds(:'c'), 'thread_reply:1', 'C 參與過作者的串，收到');

delete from public.notifications;

-- 和回覆的人互相封鎖的不收
select tests.login_as(:'c');
select public.block_user(:'e');
select tests.logout();
select tests.login_as(:'e');
select lives_ok(format($$select public.add_comment('%s', '%s', '我也要', '%s')$$, private.uuid_v7(), :'k', :'ptop'), 'E 回覆作者的串');
select tests.logout();
select is(pg_temp.kinds(:'c'), '', '和回覆的人互相封鎖的不收');

select * from finish();
rollback;
