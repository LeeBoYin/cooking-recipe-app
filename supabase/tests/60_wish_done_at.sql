-- 想做先標成做過了：mark_wish_done / unmark_wish_done（只能改自己的、沒刪除的）
begin;
select plan(10);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w_del \gset

insert into public.wishes (id, user_id, title) values (:'w1', :'alice', '麻婆豆腐');
insert into public.wishes (id, user_id, title, deleted_at) values (:'w_del', :'alice', '刪掉的想做', now());

select tests.login_as(:'bob');
select throws_ok(format($$select public.mark_wish_done('%s')$$, :'w1'), 'P0002', null, '別人不能標');
select throws_ok(format($$select public.unmark_wish_done('%s')$$, :'w1'), 'P0002', null, '別人不能復原');
select tests.logout();

select tests.login_as(:'alice');
select throws_ok(format($$update public.wishes set done_at = now() where id = '%s'$$, :'w1'), '42501', null, '不能直接改 done_at');
select throws_ok(format($$select public.mark_wish_done('%s')$$, :'w_del'), 'P0002', null, '刪除的不能標');
select ok((select (public.mark_wish_done(:'w1')).done_at is not null), '自己的可以標');
select tests.logout();

select is((select count(*)::int from public.wishes where id = :'w1' and done_at is not null), 1, '有存進去');
select tests.login_as(:'alice');
select ok((select (public.mark_wish_done(:'w1')).done_at = (select done_at from public.wishes where id = :'w1')), '重複標記保留原本的時間');
select ok((select (public.unmark_wish_done(:'w1')).done_at is null), '可以復原');
select tests.logout();
select is((select done_at from public.wishes where id = :'w1'), null, '復原後清空');
select tests.login_as(:'alice');
select throws_ok(format($$select public.unmark_wish_done('%s')$$, :'w_del'), 'P0002', null, '刪除的不能復原標記');
select tests.logout();

select * from finish();
rollback;
