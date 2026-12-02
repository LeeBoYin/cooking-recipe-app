-- 一句自我介紹與保留天數（1-15）
begin;
select plan(9);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset

select is((select bio from public.user_identities where user_id = :'alice'), null, '自我介紹預設是空的');

select tests.login_as(:'alice');
select lives_ok($$update public.user_identities set bio = '週末在廚房' where user_id = auth.uid()$$, '本人可以寫自我介紹');
select is((select bio from public.user_identities where user_id = auth.uid()), '週末在廚房', '存進去了');
select throws_ok($$update public.user_identities set bio = repeat('字', 101) where user_id = auth.uid()$$, '22001', null, '超過 100 字被擋');
select lives_ok($$update public.user_identities set bio = repeat('字', 100) where user_id = auth.uid()$$, '剛好 100 字可以');
select throws_ok($$update public.user_identities set bio = '  ' where user_id = auth.uid()$$, '23514', null, '空白不能存（要清掉就存 null）');
select lives_ok($$update public.user_identities set bio = null where user_id = auth.uid()$$, '可以清掉');
select is(public.deletion_retention_days(), 30, '回傳系統設定的保留天數（預設 30）');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from (select 1 from public.user_identities where user_id = :'alice' and bio is not null) x), 0, '別人的自我介紹沒被動到');
select tests.logout();

select * from finish();
rollback;
