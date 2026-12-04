-- 2-27 cooks.not_same_dish_key：草稿記著「不是這道菜」的答案（save_cook 的 p_fields）
begin;
select plan(13);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset

select tests.login_as(:'alice');

-- 新增時帶；沒送的鍵不動
select is((select not_same_dish_key from public.save_cook(:'c1', null, '{"title": "番茄炒蛋", "not_same_dish_key": "dish-a"}')), 'dish-a', '新增草稿時可以帶');
select is((select not_same_dish_key from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"title": "番茄炒蛋 快速"}')), 'dish-a', '沒送這個鍵就不動（舊版 App 的存法）');
select is((select not_same_dish_key from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"not_same_dish_key": "dish-b"}')), 'dish-b', '改成別道菜');

-- 空字串存 null、null 是清掉
select is((select not_same_dish_key from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"not_same_dish_key": "   "}')), null, '空字串存成 null');
select is((select not_same_dish_key from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"not_same_dish_key": "dish-c"}')), 'dish-c', '再寫回去');
select is((select not_same_dish_key from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"not_same_dish_key": null}')), null, 'null 是清掉');

-- 長度：64 字可以，65 字不行
select lives_ok(format($$select public.save_cook('%s', '%s', '{"not_same_dish_key": "%s"}')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), repeat('a', 64)), '剛好 64 字可以');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"not_same_dish_key": "%s"}')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), repeat('a', 65)), '22023', 'invalid_argument: not_same_dish_key', '超過 64 字回 invalid_argument');
select throws_ok(format($$select public.save_cook('%s', null, '{"not_same_dish_key": "%s"}')$$, :'c2', repeat('a', 65)), '22023', 'invalid_argument: not_same_dish_key', '新增時太長也擋');
select is((select count(*)::int from public.cooks where id = :'c2'), 0, '太長時沒有建立草稿');

-- 只有作者能寫：別人的草稿與不存在一樣回覆，欄位不被動到
select tests.logout();
select tests.login_as(:'bob');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"not_same_dish_key": "hack"}')$$,
  :'c1', now()), 'P0002', 'cook_not_found', '別人不能改這個欄位');
select tests.logout();
select is((select not_same_dish_key from public.cooks where id = :'c1'), repeat('a', 64), '別人沒改到');

-- 欄位 check：直接寫超過 64 字也不行（只有函式能寫，這裡用超級使用者驗證 check）
select throws_ok(format($$update public.cooks set not_same_dish_key = '%s' where id = '%s'$$, repeat('a', 65), :'c1'), '23514', null, '資料表的 check 也擋');

select * from finish();
rollback;
