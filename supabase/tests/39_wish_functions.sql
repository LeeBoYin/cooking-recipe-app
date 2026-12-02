-- add_wish、delete_wish、restore_wish（16 第五節〈想做與下次試試〉；階段一不含分享與朋友的來源）
begin;
select plan(25);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w_bob \gset
select private.uuid_v7() as w_old \gset
select private.uuid_v7() as v_alice \gset
select private.uuid_v7() as v_bob \gset
select private.uuid_v7() as c_alice \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as a1 \gset
select 'aglio-olio' as dish \gset

insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'a1', 'web:example.com/a', 'https://example.com/a', 'article', 'example.com', 'ok');
insert into public.versions (id, user_id, dish_id, dish_matched_by) values (:'v_alice', :'alice', :'dish', 'dictionary'), (:'v_bob', :'bob', :'dish', 'dictionary');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_alice', :'alice', :'v_alice', '自己的', '2026-11-20', 'published', now()),
  (:'c_bob', :'bob', :'v_bob', '鮑伯的', '2026-11-20', 'published', now());
insert into public.wishes (id, user_id, title) values (:'w_bob', :'bob', '鮑伯的想做');
insert into public.wishes (id, user_id, title, deleted_at) values (:'w_old', :'alice', '很久以前刪掉的', now() - interval '31 days');

select tests.login_as(:'alice');

select is((select title from public.add_wish(:'w1', '  麻婆豆腐 ', '  想試花椒  ')), '麻婆豆腐', '收進想做、菜名去空白');
select is((select note from public.wishes where id = :'w1'), '想試花椒', 'note 去空白');
select is((select user_id from public.wishes where id = :'w1'), :'alice'::uuid, '擁有者是呼叫的人');
select is((select shared_to_feed from public.wishes where id = :'w1'), false, '階段一沒有動態：不分享');
select is((select note from public.add_wish(:'w2', '蛋炒飯', '   ')), null, '空白的 note 當作沒寫');
select lives_ok(format($$select public.add_wish('%s', '麻婆豆腐重送')$$, :'w1'), '重送同一個 ID 算成功');
select is((select count(*)::int from public.wishes where id = :'w1'), 1, '重送不會產生兩筆');
select is((select title from public.wishes where id = :'w1'), '麻婆豆腐', '重送不改內容');
select throws_ok(format($$select public.add_wish('%s', 'x')$$, :'w_bob'), '23505', 'wish_id_taken', 'ID 被別人用了');
select throws_ok(format($$select public.add_wish('%s', '  ')$$, private.uuid_v7()), '23514', 'wish_title_required', '菜名必填');
select throws_ok(format($$select public.add_wish('%s', repeat('字', 41))$$, private.uuid_v7()), '22001', null, '菜名超過 40 字');
select throws_ok(format($$select public.add_wish('%s', 'x', repeat('字', 501))$$, private.uuid_v7()), '22001', null, 'note 超過 500 字');
select throws_ok(format($$select public.add_wish('%s', 'x', null, '%s')$$, private.uuid_v7(), private.uuid_v7()), 'P0002', 'ancestor_not_found', '祖先不存在');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, 'no-such-dish')$$, private.uuid_v7()), 'P0002', 'dish_not_found', '字典沒有這道菜');
select lives_ok(format($$select public.add_wish('%s', '義大利麵', null, '%s', '%s')$$, :'w3', :'a1', :'dish'), '帶祖先與一道菜');
select is((select ancestor_id || '/' || dish_id from public.wishes where id = :'w3'), :'a1' || '/' || :'dish', '祖先與一道菜存起來');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, null, '%s')$$, private.uuid_v7(), :'c_bob'), 'P0002', 'source_not_available', '朋友的紀錄看不到（階段一沒有好友）');
select throws_ok(format($$select public.add_wish('%s', 'x', null, null, null, '%s')$$, private.uuid_v7(), :'c_alice'), 'P0002', 'source_not_available', '自己的紀錄不能當來源');

select lives_ok(format($$select public.delete_wish('%s')$$, :'w2'), '刪除想做（軟刪除）');
select isnt((select deleted_at from public.wishes where id = :'w2'), null, '填 deleted_at，資料還在');
select is((select deleted_at is null from public.restore_wish(:'w2')), true, '保留期限內復原');
select throws_ok(format($$select public.restore_wish('%s')$$, :'w_old'), '23514', 'wish_not_restorable', '超過保留期限不能復原');
select throws_ok(format($$select public.delete_wish('%s')$$, :'w_bob'), 'P0002', 'wish_not_found', '不能刪別人的');
select tests.logout();

select throws_ok(format($$select public.add_wish('%s', 'x')$$, private.uuid_v7()), '42501', null, '沒登入不能收進想做');
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok(format($$select public.add_wish('%s', 'x')$$, private.uuid_v7()), '42501', 'forbidden', '帳號停用不能寫');
select tests.logout();

select * from finish();
rollback;
