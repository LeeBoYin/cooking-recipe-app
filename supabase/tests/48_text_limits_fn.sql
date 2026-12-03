-- 字數上限給 App 讀（1-26）
begin;
select plan(4);

select tests.create_user('alice@zhusha.test') as alice \gset

select tests.login_as(:'alice');
select is((public.text_limits() ->> 'body')::int, 3000, '做法和心得上限 3000');
select is((public.text_limits() ->> 'wish_note')::int, 500, '想做的備註上限 500');
select tests.logout();

set local role anon;
select throws_ok($$select public.text_limits()$$, '42501', null, '沒登入不能讀');
reset role;

select tests.login_as(:'alice');
select throws_ok($$select * from public.app_config$$, '42501', null, 'app_config 本身還是不開放');
select tests.logout();

select * from finish();
rollback;
