-- 2-132 字典審查（02 N〈字典審查〉）：AI 不同意的、沒對到的想做、修正一道菜，以及哪些菜名可以列、不回人數與時間
begin;
select plan(65);

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';

insert into public.dishes (id, origin, name, aliases, match_terms, deprecated) values
  ('zz-jelly', 'dictionary', '測試凍', '{}', private.match_terms('測試凍', '{}'), false),
  ('zz-soup', 'dictionary', '測試湯品', '{}', private.match_terms('測試湯品', '{}'), false),
  ('zz-gone', 'dictionary', '淘汰測試菜', '{}', private.match_terms('淘汰測試菜', '{}'), true);

-- 建一個版本和它的第一筆紀錄，回傳版本 ID
create function tests.mk(p_user uuid, p_title text, p_dish text, p_by text, p_base uuid default null) returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id, dish_id, dish_matched_by, branched_from_version_id, label)
    values (v, p_user, p_dish, p_by, p_base, case when p_base is not null then '另一版' end);
  insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at)
    values (private.uuid_v7(), p_user, v, p_title, '私人內文', '2026-11-01', 'published', now());
  return v;
end $$;
create function tests.cook_of(p_version uuid) returns uuid language sql as $$
  select id from public.cooks where version_id = p_version order by published_at, id limit 1 $$;
create function tests.dish_of(p_version uuid) returns text language sql as $$
  select coalesce(v.dish_id || ':' || v.dish_matched_by, 'none') from public.versions v where v.id = p_version $$;
create function tests.objection(p_version uuid) returns text language sql as $$
  select o.dish_id || ':' || o.name from private.version_dish_objections o where o.version_id = p_version $$;
create function tests.run_organize(p_version uuid, p_extra jsonb) returns text language plpgsql as $$
declare
  v_cook uuid := tests.cook_of(p_version);
  v_job uuid;
begin
  delete from public.background_jobs where dedupe_key = v_cook::text;
  insert into public.background_jobs (kind, dedupe_key, payload, status, attempts, locked_at)
    values ('organize_cook', v_cook::text, jsonb_build_object('cook_id', v_cook), 'running', 1, now())
    returning id into v_job;
  return public.complete_organize_cook(v_job, jsonb_build_object(
    'text_hash', public.organize_cook_context(v_job) ->> 'text_hash', 'compared_to_cook_ids', '[]'::jsonb,
    'changes', '[]'::jsonb, 'ai_distance', null, 'model', 'claude-sonnet-5-5') || p_extra);
end;
$$;

---------------------------------------------------------------------------
-- 記下 AI 不同意結尾對到的那一道
---------------------------------------------------------------------------
select tests.mk(:'a', '神奇測試凍', 'zz-jelly', 'suffix') as va \gset
select tests.mk(:'b', ' 神奇測試凍 ', 'zz-jelly', 'suffix') as vb \gset
select tests.mk(:'c', '獨門測試凍', 'zz-jelly', 'suffix') as vc \gset

select is(tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "怪怪果凍"}'), 'done', 'AI 沒選候選、給了通用菜名');
select is(tests.dish_of(:'va'), 'zz-jelly:suffix', '結尾對到的照舊保留');
select is(tests.objection(:'va'), 'zz-jelly:怪怪果凍', '記下 AI 覺得的');
select is((select count(*)::int from private.version_suggested_names where version_id = :'va'), 0, '不算進沒對到的通用菜名');
select tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "測試凍"}');
select is(tests.objection(:'va'), null, '通用菜名就是現在這一道：不算不同意，拿掉上次的');
select tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "怪怪果凍"}');
select tests.run_organize(:'va', '{"dish_id": null}');
select is(tests.objection(:'va'), null, '這次沒給名稱：拿掉上次的');
select tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "怪怪果凍"}');
select tests.run_organize(:'va', '{"dish_id": "zz-jelly"}');
select is(tests.objection(:'va'), null, 'AI 這次同意了：拿掉上次的');
select tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "怪怪果凍"}');
select tests.run_organize(:'vb', '{"dish_id": null, "suggested_name": "清涼甜點"}');
select tests.run_organize(:'vc', '{"dish_id": null, "suggested_name": "獨門甜點"}');
select is(tests.objection(:'vc'), 'zz-jelly:獨門甜點', '只有一個人寫過的也記著，只是不列出來');

set local role service_role;
select is(public.admin_list_disputed_dishes(:'admin'),
  '[{"name": "神奇測試凍", "dish_id": "zz-jelly", "dish_name": "測試凍", "ai_names": ["怪怪果凍", "清涼甜點"]}]'::jsonb,
  'AI 不同意的：同一個菜名合成一列，只有這幾個欄位；一個人寫過的不出現');
reset role;

-- 兩個人寫過、只有其中一個人的版本 AI 不同意：照樣列
delete from private.version_dish_objections where version_id = :'vb';
select is(jsonb_array_length(public.admin_list_disputed_dishes(:'admin')), 1, '菜名兩個人寫過就列，不必兩邊都不同意');
-- 刪掉之後只剩一個人寫過
update public.cooks set deleted_at = now() where version_id = :'vb';
select is(public.admin_list_disputed_dishes(:'admin'), '[]'::jsonb, '另一個人刪掉了：只剩一個人寫過，不列');
update public.cooks set deleted_at = null where version_id = :'vb';
-- 字典更新後對到別道：這一筆不算數
update public.versions set dish_id = 'zz-soup' where id = :'va';
select is(public.admin_list_disputed_dishes(:'admin'), '[]'::jsonb, '已經對到別道的不列');
update public.versions set dish_id = 'zz-jelly' where id = :'va';
update public.dishes set match_terms = match_terms || private.match_terms('怪怪果凍', '{}') where id = 'zz-jelly';
select is(public.admin_list_disputed_dishes(:'admin'), '[]'::jsonb, '字典補了別名，AI 說的就是現在這一道：不列');
update public.dishes set match_terms = private.match_terms('測試凍', '{}') where id = 'zz-jelly';
select is(jsonb_array_length(public.admin_list_disputed_dishes(:'admin')), 1, '（還原，下面修正用）');

---------------------------------------------------------------------------
-- 修正一道菜
---------------------------------------------------------------------------
select tests.mk(:'a', '別的名字', 'zz-jelly', 'suffix', :'va') as va_branch \gset
select tests.mk(:'c', '神奇測試凍', null, null) as v_null \gset
select tests.mk(:'c', '神奇測試凍', 'zz-soup', 'dictionary') as v_dict \gset
select tests.mk(:'c', '不相干的菜', 'zz-jelly', 'suffix') as v_other \gset
select private.uuid_v7() as w_follow \gset
insert into public.wishes (id, user_id, title, dish_id, source_cook_id) values
  (:'w_follow', :'b', '神奇測試凍', 'zz-jelly', tests.cook_of(:'va'));

set local role service_role;
select throws_ok(format($$select public.admin_correct_dish(%L, '獨門測試凍', 'zz-soup')$$, :'admin'), 'P0002', 'dish_name_not_found', '只有一個人寫過的不能修正');
select throws_ok(format($$select public.admin_correct_dish(%L, '沒有人寫過', 'zz-soup')$$, :'admin'), 'P0002', 'dish_name_not_found', '沒有這個菜名');
select throws_ok(format($$select public.admin_correct_dish(%L, '神奇測試凍', 'zz-nope')$$, :'admin'), '22023', 'invalid_input', '字典沒有的不行');
select throws_ok(format($$select public.admin_correct_dish(%L, '神奇測試凍', 'zz-gone')$$, :'admin'), '22023', 'invalid_input', '淘汰的不行');
select throws_ok(format($$select public.admin_correct_dish(%L, '神奇測試凍', null)$$, :'admin'), '22023', 'invalid_input', '一定要選一道');
select throws_ok(format($$select public.admin_correct_dish(%L, '神奇測試凍', 'zz-soup')$$, :'a'), '42501', null, '一般使用者當管理員參數也不行');
select lives_ok(format($$select public.admin_correct_dish(%L, ' 神奇測試凍', 'zz-soup')$$, :'admin'), '修正');
reset role;

select is(tests.dish_of(:'va'), 'zz-soup:admin', '第一個人的版本');
select is(tests.dish_of(:'vb'), 'zz-soup:admin', '第二個人的版本');
select is(tests.dish_of(:'va_branch'), 'zz-soup:admin', '同一組另開的版本一起');
select is(tests.dish_of(:'v_null'), 'zz-soup:admin', '還沒對到的也一起');
select is(tests.dish_of(:'v_dict'), 'zz-soup:admin', '已經是這一道的也記成 admin，之後不再改');
select is(tests.dish_of(:'v_other'), 'zz-jelly:suffix', '別的菜名不動');
select is((select dish_id from public.wishes where id = :'w_follow'), 'zz-soup', '跟著它的想做一起');
select is((select dish_id from public.posts where id = tests.cook_of(:'va')), 'zz-soup', '動態的 dish_id 一起');
select is(tests.objection(:'va'), null, '不同意的那一筆拿掉');
select is(public.admin_list_disputed_dishes(:'admin'), '[]'::jsonb, '修正之後不再列');
select results_eq($$select target_type, target_id, detail from public.admin_audit_logs where action = 'dish.correct'$$,
  $$values (null::text, null::text, '{"from": [{"id": "zz-jelly", "name": "測試凍"}, {"id": "zz-soup", "name": "測試湯品"}, null], "to": {"id": "zz-soup", "name": "測試湯品"}}'::jsonb)$$,
  '操作紀錄只有從哪一道改成哪一道');
select ok((select detail::text !~ '神奇' from public.admin_audit_logs where action = 'dish.correct'), '操作紀錄沒有菜名原文');

-- AI 與字典更新都不再改
select tests.run_organize(:'va', '{"dish_id": "zz-jelly"}');
select is(tests.dish_of(:'va'), 'zz-soup:admin', 'AI 選了另一道也不改');
select tests.run_organize(:'va', '{"dish_id": null, "suggested_name": "測試凍"}');
select is(tests.dish_of(:'va') || coalesce(tests.objection(:'va'), ''), 'zz-soup:admin', 'AI 給的通用菜名也不改、不再記不同意');
-- 另一筆同一組的整理，不會把這一組改掉
select tests.run_organize(:'va_branch', '{"dish_id": "zz-jelly"}');
select is(tests.dish_of(:'va') || ' ' || tests.dish_of(:'va_branch'), 'zz-soup:admin zz-soup:admin', '從另開的版本整理也一樣');
update public.dishes set match_terms = match_terms || private.match_terms('神奇測試凍', '{}') where id = 'zz-jelly';
select private.rematch_dishes();
select is(tests.dish_of(:'va') || ' ' || tests.dish_of(:'va_branch'), 'zz-soup:admin zz-soup:admin', '字典更新後菜名完全相同，也不改');
select is((select dish_id from public.wishes where id = :'w_follow'), 'zz-soup', '跟著它的想做也不變');
update public.dishes set match_terms = private.match_terms('測試凍', '{}') where id = 'zz-jelly';

-- 維持現在的：選現在這一道
select tests.mk(:'a', '好吃測試凍', 'zz-jelly', 'suffix') as vk \gset
select tests.mk(:'b', '好吃測試凍', 'zz-jelly', 'suffix') as vk2 \gset
select tests.run_organize(:'vk', '{"dish_id": null, "suggested_name": "怪怪果凍"}');
select public.admin_correct_dish(:'admin', '好吃測試凍', 'zz-jelly');
select is(tests.dish_of(:'vk'), 'zz-jelly:admin', '維持現在的：同一道，記成 admin');
select is(public.admin_list_disputed_dishes(:'admin'), '[]'::jsonb, '維持之後不再列');

---------------------------------------------------------------------------
-- AI 對應的抽查
---------------------------------------------------------------------------
select tests.mk(:'a', '黑黑的一鍋', 'zz-soup', 'ai') as ai1 \gset
select tests.mk(:'b', '黑黑的一鍋', 'zz-soup', 'ai') as ai2 \gset
select tests.mk(:'c', '只有我的一鍋', 'zz-soup', 'ai') as ai3 \gset
set local role service_role;
select is(public.admin_list_ai_matched_dishes(:'admin'),
  '[{"name": "黑黑的一鍋", "dish_id": "zz-soup", "dish_name": "測試湯品"}]'::jsonb,
  '抽查：只有這三個欄位，一個人寫過的不出現');
select lives_ok(format($$select public.admin_correct_dish(%L, '黑黑的一鍋', 'zz-jelly')$$, :'admin'), '抽查的也能修正');
select is(public.admin_list_ai_matched_dishes(:'admin'), '[]'::jsonb, '修正之後不再列');
reset role;

---------------------------------------------------------------------------
-- 沒對到的想做也列進「字典裡沒有的菜名」
---------------------------------------------------------------------------
select tests.mk(:'a', '謎之料理甲', null, null) as u1 \gset
select tests.mk(:'a', '謎之料理乙', null, null) as u2 \gset
select tests.mk(:'a', '謎之料理丙', null, null) as u3 \gset
insert into private.version_suggested_names (version_id, name) values (:'u2', '清冰箱鍋');
select private.uuid_v7() as w_copy_from \gset
insert into public.wishes (id, user_id, title) values
  (private.uuid_v7(), :'b', '謎之料理甲'),   -- 自己寫的，和紀錄合起來兩個人
  (private.uuid_v7(), :'b', '謎之料理乙'),   -- 跟著紀錄的通用菜名
  (private.uuid_v7(), :'a', '只有想做'),
  (private.uuid_v7(), :'b', '只有想做'),
  (private.uuid_v7(), :'c', '一個人想做'),
  (:'w_copy_from', :'a', '朋友的想做');
insert into public.wishes (id, user_id, title, source_cook_id) values
  (private.uuid_v7(), :'b', '謎之料理丙', tests.cook_of(:'u3'));   -- 從朋友的紀錄帶過來，沒改過
insert into public.wishes (id, user_id, title, source_wish_id) values
  (private.uuid_v7(), :'b', '朋友的想做', :'w_copy_from');
insert into public.wishes (id, user_id, title, deleted_at) values
  (private.uuid_v7(), :'a', '刪掉的想做', now()), (private.uuid_v7(), :'b', '刪掉的想做', now());
select private.refresh_unmatched_dish_names();
set local role service_role;
select set_eq(format($$select x ->> 'name' from jsonb_array_elements(public.admin_list_unmatched_dishes(%L)) x$$, :'admin'),
  array['謎之料理甲', '清冰箱鍋', '只有想做'],
  '紀錄與想做合起來兩個人以上寫過的；從朋友帶過來的菜名不算第二個人，刪掉的不算');
select set_eq(format($$select distinct k from jsonb_array_elements(public.admin_list_unmatched_dishes(%L)) x, jsonb_object_keys(x) k$$, :'admin'),
  array['name_key', 'name', 'review_status', 'suggestion'], '不回人數、筆數與時間');
reset role;
-- 改過菜名的算自己寫的
update public.wishes set title = '我改過的菜名' where title = '謎之料理丙';
insert into public.wishes (id, user_id, title) values (private.uuid_v7(), :'c', '我改過的菜名');
select private.refresh_unmatched_dish_names();
select ok(public.admin_list_unmatched_dishes(:'admin') @> '[{"name": "我改過的菜名"}]', '從朋友帶過來、改過菜名的算自己寫的');

-- 依人數排序（不回人數）
insert into public.wishes (id, user_id, title) values (private.uuid_v7(), :'c', '只有想做');
select private.refresh_unmatched_dish_names();
select is(public.admin_list_unmatched_dishes(:'admin') -> 0 ->> 'name', '只有想做', '最多人寫過的排最前面');

---------------------------------------------------------------------------
-- 只有一個人寫過的：只列 AI 給的通用菜名（2-133）
---------------------------------------------------------------------------
select tests.mk(:'a', 'Secret 老王的週末燉鍋', null, null) as s1 \gset
select tests.mk(:'a', '只有原文的菜', null, null) as s2 \gset
insert into private.version_suggested_names (version_id, name) values (:'s1', 'BBQ燉鍋');
-- 同一個人用原文寫了和通用菜名只差大小寫的，也不能換成他寫的寫法
select tests.mk(:'a', 'bbq燉鍋', null, null) as s3 \gset
update public.cooks set published_at = now() + interval '1 minute' where version_id = :'s3';
select private.refresh_unmatched_dish_names();
select is((select user_count from public.unmatched_dish_names where name_key = 'bbq燉鍋'), 1, '（還是一個人）');
set local role service_role;
select ok(public.admin_list_unmatched_dishes(:'admin') @> '[{"name": "BBQ燉鍋"}]', '一個人寫過的列通用菜名');
select ok(not public.admin_list_unmatched_dishes(:'admin') @> '[{"name": "bbq燉鍋"}]', '不換成那個人自己的寫法');
select ok(public.admin_list_unmatched_dishes(:'admin', 'all')::text !~ '老王|Secret|只有原文', '不顯示原文；沒有通用菜名的不列');
select is((select count(distinct (select array_agg(k order by k) from jsonb_object_keys(x) k))::int
  from jsonb_array_elements(public.admin_list_unmatched_dishes(:'admin', 'all')) x), 1, '每一列的欄位都一樣，看不出哪個只有一個人寫過');
select throws_ok(format($$select public.admin_review_dish_name(%L, '只有原文的菜', 'skip')$$, :'admin'), 'P0002', 'dish_name_not_found', '沒列出來的不能標記');
select lives_ok(format($$select public.admin_review_dish_name(%L, 'bbq燉鍋', 'seen')$$, :'admin'), '列出來的可以標記');
reset role;
-- 通用菜名沒了（重新整理時沒給）：不再列，標記留著
delete from private.version_suggested_names where version_id = :'s1';
select private.refresh_unmatched_dish_names();
select ok(public.admin_list_unmatched_dishes(:'admin', 'all')::text !~* 'bbq|老王', '通用菜名拿掉之後不再列');
-- 第二個人也寫了：可以列原本的菜名
select tests.mk(:'b', '只有原文的菜', null, null) as s4 \gset
select private.refresh_unmatched_dish_names();
select ok(public.admin_list_unmatched_dishes(:'admin') @> '[{"name": "只有原文的菜"}]', '第二個人寫過之後列原本的菜名');

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select throws_ok(format($$select public.admin_list_disputed_dishes(%L)$$, :'a'), '42501', null, '不是管理員：看不到 AI 不同意的');
select throws_ok(format($$select public.admin_list_ai_matched_dishes(%L)$$, :'a'), '42501', null, '不是管理員：看不到抽查');
select tests.login_as(:'a');
select throws_ok($$select public.admin_list_disputed_dishes(null)$$, '42501', null, 'App 呼叫不到 AI 不同意的');
select throws_ok($$select public.admin_correct_dish(null, 'x', 'zz-soup')$$, '42501', null, 'App 呼叫不到修正');
select throws_ok($$select * from private.version_dish_objections$$, '42501', null, 'App 讀不到 AI 的意見');
select tests.logout();
select tests.login_as(:'admin');
select throws_ok($$select public.admin_correct_dish(null, 'x', 'zz-soup')$$, '42501', null, '管理員也只能經過 admin 函式');
select tests.logout();
set local role service_role;
select throws_ok($$select * from private.version_dish_objections$$, '42501', null, 'service_role 也不能直接讀');
select throws_ok($$select * from private.shared_cook_titles()$$, '42501', null, 'service_role 也拿不到人數');
select throws_ok($$select * from private.reviewable_dish_names()$$, '42501', null, 'service_role 也不能直接讀可以列的菜名');
reset role;

select * from finish();
rollback;
