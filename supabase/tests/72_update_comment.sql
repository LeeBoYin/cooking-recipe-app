-- 2-98 編輯留言：update_comment
-- A 是動態作者；好友 A–B、A–C；D 誰都不認識。
begin;
select plan(16);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now()),
  (least(:'a'::uuid, :'c'::uuid), greatest(:'a'::uuid, :'c'::uuid), 'accepted', :'a', 'invite', now());

select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as m1 \gset
select private.uuid_v7() as m2 \gset
select private.uuid_v7() as m3 \gset

insert into public.versions (id, user_id, venue_user_id) values (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'ca', :'a', :'va', 'A的紅燒肉', '2026-11-20', 'published', 'friends', now() - interval '3 days');

-- B 留言、A 回覆（回覆也要能改）；A 回覆時 B 收到一則通知
select tests.login_as(:'b');
select public.add_comment(:'m1', :'ca', '原本的留言');
select tests.logout();
select tests.login_as(:'a');
select public.add_comment(:'m2', :'ca', '原本的回覆', :'m1');
select tests.logout();

-- 時間往前挪，才看得出 created_at 沒被動到
update public.comments set created_at = created_at - interval '1 day' where id in (:'m1', :'m2');
create temp table before_edit as select id, created_at from public.comments;
create temp table notif_before as select count(*)::int as n from public.notifications;
grant select on before_edit, notif_before to authenticated;

select tests.login_as(:'b');
select is((select text from public.update_comment(:'m1', '  改過的留言  ')), '改過的留言', '本人可以改自己的留言（去空白）');
select is((select text from public.comments where id = :'m1'), '改過的留言', '內容已更新');
select is((select c.created_at from public.comments c where c.id = :'m1'),
  (select b.created_at from before_edit b where b.id = :'m1'), 'created_at 沒變');
select throws_ok(format($$select public.update_comment('%s', '想改別人的')$$, :'m2'), '42501', 'comment_forbidden', '不能改別人的留言');
select throws_ok(format($$select public.update_comment('%s', '   ')$$, :'m1'), '23514', null, '空白被擋');
select throws_ok(format($$select public.update_comment('%s', repeat('字', 501))$$, :'m1'), '22001', null, '超過 500 字被擋');
select is((select text from public.update_comment(:'m1', repeat('字', 500))), repeat('字', 500), '剛好 500 字可以');
select throws_ok(format($$update public.comments set text = 'x' where id = '%s'$$, :'m1'), '42501', null, '不能直接改留言表');
select tests.logout();

select tests.login_as(:'a');
select is((select text from public.update_comment(:'m2', '改過的回覆')), '改過的回覆', '回覆本人也可以改');
select throws_ok(format($$select public.update_comment('%s', '動態作者想改別人的')$$, :'m1'), '42501', 'comment_forbidden', '動態的作者也不能改別人的留言');
select tests.logout();

select tests.login_as(:'c');
select throws_ok(format($$select public.update_comment('%s', 'x')$$, :'m1'), '42501', 'comment_forbidden', '看得到動態的朋友不能改別人的');
select tests.logout();

select tests.login_as(:'d');
select throws_ok(format($$select public.update_comment('%s', 'x')$$, :'m1'), 'P0002', 'comment_not_found', '看不到動態的人改不了');
select tests.logout();

select tests.login_as(:'b');
select throws_ok(format($$select public.update_comment('%s', 'x')$$, private.uuid_v7()), 'P0002', 'comment_not_found', '不存在的留言');
select public.delete_comment(:'m1');
select throws_ok(format($$select public.update_comment('%s', 'x')$$, :'m1'), 'P0002', 'comment_not_found', '刪掉的留言不能改');
select tests.logout();

select is((select count(*)::int from public.notifications), (select n from notif_before), '編輯不發通知');
select is((select c.created_at from public.comments c where c.id = :'m2'),
  (select b.created_at from before_edit b where b.id = :'m2'), '回覆的 created_at 沒變');

select * from finish();
rollback;
