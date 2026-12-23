-- 時節卡的後台（2-121；02 N、16 第五節）。M 系統管理員；V 一般人
begin;
select plan(13);

select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('v@zhusha.test') as v \gset
update public.user_profiles set role = 'user' where role = 'system_admin';
update public.user_profiles set role = 'system_admin' where user_id = :'m';

delete from public.posts where kind = 'seasonal';
delete from public.seasonal_cards;
insert into public.seasonal_cards (year, month, status, source, title, body, published_at)
  values (2027, 1, 'published', 'ai', '舊標題', '舊短文', now());
insert into public.seasonal_cards (year, month, status, source, title, body)
  values (2027, 2, 'draft', 'template', '二月', '二月的短文');
select id as jan from public.seasonal_cards where month = 1 \gset
select id as feb from public.seasonal_cards where month = 2 \gset

select tests.login_as(:'v');
select throws_ok(format($$select public.admin_list_seasonal_cards('%s')$$, :'v'), '42501', null, '一般使用者不能呼叫清單');
select throws_ok(format($$select public.admin_update_seasonal_card('%s', '%s', 'x', 'y')$$, :'v', :'jan'), '42501', null, '也不能改');
select tests.logout();

select throws_ok(format($$select public.admin_list_seasonal_cards('%s')$$, :'v'), '42501', 'forbidden', '不是管理員的 id 不行');
select is((select array_agg(month::int) from public.admin_list_seasonal_cards(:'m')), array[2, 1], '草稿與已發佈的都列出，新的在前');

select lives_ok(format($$select public.admin_update_seasonal_card('%s', '%s', '  新標題 ', '新短文')$$, :'m', :'jan'), '已發佈的可以改');
select results_eq(format($$select title, body, status, edited_at is not null from public.seasonal_cards where id = '%s'$$, :'jan'),
  $$values ('新標題', '新短文', 'published', true)$$, '存去頭尾空白的文字、記下改過');
select is((select count(*)::int from public.admin_audit_logs where action = 'seasonal_card.update' and target_id = :'jan'), 1, '留操作紀錄');

select lives_ok(format($$select public.admin_update_seasonal_card('%s', '%s', '二月', '二月的短文')$$, :'m', :'feb'), '草稿沒改內容');
select ok((select edited_at is null from public.seasonal_cards where id = :'feb')
  and not exists (select 1 from public.admin_audit_logs where target_id = :'feb'), '內容沒變不記');

select throws_ok(format($$select public.admin_update_seasonal_card('%s', '%s', '   ', 'y')$$, :'m', :'feb'), '22023', 'invalid_input', '標題不能空白');
select throws_ok(format($$select public.admin_update_seasonal_card('%s', '%s', repeat('字', 21), 'y')$$, :'m', :'feb'), '22023', 'invalid_input', '標題最多 20 字');
select throws_ok(format($$select public.admin_update_seasonal_card('%s', '%s', 'x', repeat('字', 151))$$, :'m', :'feb'), '22023', 'invalid_input', '短文最多 150 字');
select throws_ok(format($$select public.admin_update_seasonal_card('%s', private.uuid_v7(), 'x', 'y')$$, :'m'), 'P0002', 'seasonal_card_not_found', '找不到的卡');

select * from finish();
rollback;
