-- 1-13 背景整理：排隊點、organize_cook_context、complete_organize_cook（16 第三、五節；03〈整理一筆紀錄〉）
begin;
select plan(60);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c3 \gset
select private.uuid_v7() as c4 \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as v1 \gset
select private.uuid_v7() as v2 \gset
select private.uuid_v7() as v_bob \gset
select private.uuid_v7() as v_branch \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
select private.uuid_v7() as p5 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'alice'::text, :'p1'), (:'alice', :'p2'), (:'alice', :'p3'), (:'alice', :'p4'), (:'bob', :'p5')) t (u, p),
     (values (''), ('_feed'), ('_thumb')) x (s);

---------------------------------------------------------------------------
-- 權限：只有 service_role
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok($$select public.organize_cook_context(gen_random_uuid())$$, '42501', null, '使用者不能呼叫 organize_cook_context');
select throws_ok($$select public.complete_organize_cook(gen_random_uuid(), null)$$, '42501', null, '使用者不能呼叫 complete_organize_cook');
select throws_ok($$select private.enqueue_organize_cook(gen_random_uuid(), interval '0')$$, '42501', null, '使用者不能直接排隊');
select throws_ok($$select * from public.background_jobs$$, '42501', null, '使用者讀不到任務佇列');
select tests.logout();
set local role anon;
select throws_ok($$select public.organize_cook_context(gen_random_uuid())$$, '42501', null, '匿名不能呼叫 organize_cook_context');
reset role;
select ok(has_function_privilege('service_role', 'public.organize_cook_context(uuid)', 'execute'), 'service_role 能執行 organize_cook_context');
select ok(has_function_privilege('service_role', 'public.complete_organize_cook(uuid, jsonb)', 'execute'), 'service_role 能執行 complete_organize_cook');

---------------------------------------------------------------------------
-- 發佈時排隊
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select public.save_cook(:'c1', null, '{"title": "滷肉飯", "body": "冰糖炒出糖色，加醬油。"}',
  format('{"id": "%s", "new": true}', :'v1')::jsonb, format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p1')::jsonb);
select tests.logout();
select is((select count(*)::int from public.background_jobs where kind = 'organize_cook'), 0, '草稿不排隊');
select tests.login_as(:'alice');
select public.publish_cook(:'c1');
select tests.logout();
select is((select count(*)::int from public.background_jobs where kind = 'organize_cook' and dedupe_key = :'c1'), 1, '發佈時排一個任務');
select is((select requested_by from public.background_jobs where dedupe_key = :'c1'), :'alice'::uuid, '用量算在作者身上');
select is((select payload ->> 'cook_id' from public.background_jobs where dedupe_key = :'c1'), :'c1', 'payload 只有紀錄的 ID');
select ok((select run_after <= now() from public.background_jobs where dedupe_key = :'c1'), '發佈的整理馬上可以領');

-- 補寫：還在排隊的往後推 5 分鐘，不多排
select tests.login_as(:'alice');
select public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"body": "冰糖炒出糖色，加醬油與米酒。"}');
select tests.logout();
select is((select count(*)::int from public.background_jobs where dedupe_key = :'c1'), 1, '補寫：同一筆只有一個任務');
select ok((select run_after > now() + interval '4 minutes' from public.background_jobs where dedupe_key = :'c1'), '補寫：延到 5 分鐘後');

-- 停用的與暫停 AI 的帳號不排
update public.user_profiles set ai_paused = true where user_id = :'bob';
select tests.login_as(:'bob');
select public.save_cook(:'c_bob', null, '{"title": "鮑伯的炒蛋"}', format('{"id": "%s", "new": true}', :'v_bob')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p5')::jsonb);
select public.publish_cook(:'c_bob');
select tests.logout();
select is((select count(*)::int from public.background_jobs where dedupe_key = :'c_bob'), 0, '暫停 AI 的帳號：紀錄發佈了、不排整理');
select is((select status from public.cooks where id = :'c_bob'), 'published', '紀錄照常發佈');

---------------------------------------------------------------------------
-- 讀：organize_cook_context
---------------------------------------------------------------------------
update public.background_jobs set run_after = now() where dedupe_key = :'c1';
set local role service_role;
select is(jsonb_array_length(public.claim_background_jobs('organize_cook', 10)), 1, '領到一個任務');
reset role;
select id as job1 from public.background_jobs where dedupe_key = :'c1' \gset

set local role service_role;
select is((public.organize_cook_context(:'job1') ->> 'empty')::boolean, false, 'context：有內容');
select is(public.organize_cook_context(:'job1') #>> '{cook,title}', '滷肉飯', 'context：菜名');
select is(public.organize_cook_context(:'job1') ->> 'has_dish', 'true', 'context：菜名對得到字典，版本已有 dish_id');
select is(jsonb_array_length(public.organize_cook_context(:'job1') -> 'dishes'), 0, 'context：版本已有 dish_id 就不送一道菜的候選');
select ok(public.organize_cook_context(:'job1') -> 'ingredients' @> '[{"id": "sugar"}]', 'context：文字裡有「糖」，食材候選有 sugar');
select ok(public.organize_cook_context(:'job1') -> 'ingredients' @> '[{"id": "soy-sauce"}]', 'context：食材候選有 soy-sauce');
select ok(not (public.organize_cook_context(:'job1') -> 'ingredients' @> '[{"id": "salt"}]'), 'context：文字裡沒有的不送');
select is((public.organize_cook_context(:'job1') -> 'ingredients' -> 0 -> 'terms') is not null, true, 'context：候選帶比對用的名稱與別名');
select is(public.organize_cook_context(:'job1') -> 'compare', '[]'::jsonb, 'context：沒有標星的別筆，沒有比較對象');
select is(public.organize_cook_context(:'job1') ->> 'user_id', :'alice', 'context：帶作者（用量算在他身上）');
reset role;

-- 對不到字典的版本：送一道菜的候選；有標星的另一筆當比較對象
select tests.login_as(:'alice');
select public.save_cook(:'c2', null, '{"title": "家裡的滷肉飯", "body": "第一次做。"}', format('{"id": "%s", "new": true}', :'v2')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p2')::jsonb);
select public.publish_cook(:'c2');
select public.save_cook(:'c3', null, '{"title": "家裡的滷肉飯", "body": "這次少糖，改用氣炸鍋。"}', format('{"id": "%s"}', :'v2')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p3')::jsonb);
select public.publish_cook(:'c3');
select public.star_cook(:'v2', :'c2');
select tests.logout();
-- 同版本的標題不在字典名稱裡：先確認這個版本是對不到的，再測候選
update public.versions set dish_id = null, dish_matched_by = null where id = :'v2';
update public.background_jobs set run_after = now() where dedupe_key in (:'c2', :'c3');
set local role service_role;
select public.claim_background_jobs('organize_cook', 10);
reset role;
select id as job3 from public.background_jobs where dedupe_key = :'c3' \gset
select id as job2 from public.background_jobs where dedupe_key = :'c2' \gset

set local role service_role;
select is(public.organize_cook_context(:'job3') ->> 'has_dish', 'false', 'context：版本還沒有 dish_id');
select ok(public.organize_cook_context(:'job3') -> 'dishes' @> '[{"id": "lu-rou-fan"}]', 'context：一道菜的候選有滷肉飯');
select ok(jsonb_array_length(public.organize_cook_context(:'job3') -> 'dishes') <= 10, 'context：一道菜的候選最多 10 道');
select is(public.organize_cook_context(:'job3') #>> '{compare,0,id}', :'c2', 'context：比較對象是版本標星的那一筆');
select is(public.organize_cook_context(:'job3') ->> 'compare_ids', jsonb_build_array(:'c2')::text, 'context：另外給比較對象的 ID');
select ok(public.organize_cook_context(:'job3') -> 'equipment' @> '[{"id": "air-fryer"}]', 'context：廚具候選有氣炸鍋');
select is((public.organize_cook_context(:'job2') -> 'compare'), '[]'::jsonb, 'context：標星的那一筆自己沒有比較對象');
reset role;

---------------------------------------------------------------------------
-- 寫：complete_organize_cook
---------------------------------------------------------------------------
set local role service_role;
select is(public.complete_organize_cook(:'job3', jsonb_build_object(
  'text_hash', public.organize_cook_context(:'job3') ->> 'text_hash',
  'compared_to_cook_ids', jsonb_build_array(:'c2'),
  'changes', '[{"op": "less", "ingredientId": "sugar", "label": "少糖"}, {"op": "equipment", "equipmentTypeId": "air-fryer", "label": "用氣炸鍋"}]'::jsonb,
  'ai_distance', 'tweak', 'model', 'claude-sonnet-5-5', 'dish_id', 'lu-rou-fan')), 'done', '寫回：done');
reset role;
select is((select data -> 'changes' -> 0 ->> 'label' from public.cook_diffs where cook_id = :'c3'), '少糖', '寫進 cook_diffs');
select is((select compared_to_cook_ids from public.cook_diffs where cook_id = :'c3'), array[:'c2'::uuid], '記下比較的對象');
select is((select ai_distance from public.cook_diffs where cook_id = :'c3'), 'tweak', '記下 AI 判斷的改多少');
select is((select stale from public.cook_diffs where cook_id = :'c3'), false, 'stale 是假');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v2'), 'lu-rou-fan:ai', '版本的 dish_id 空著才寫，記 ai');
select is((select status from public.background_jobs where id = :'job3'), 'done', '任務完成');

-- 不覆蓋已有的 dish_id
set local role service_role;
select public.complete_organize_cook(:'job2', jsonb_build_object(
  'text_hash', public.organize_cook_context(:'job2') ->> 'text_hash', 'compared_to_cook_ids', '[]'::jsonb, 'changes', '[]'::jsonb,
  'ai_distance', null, 'model', 'claude-sonnet-5-5', 'dish_id', 'kong-rou-fan'));
reset role;
select is((select dish_id from public.versions where id = :'v2'), 'lu-rou-fan', '版本已經有 dish_id 就不覆蓋');
select is((select jsonb_array_length(data -> 'changes') from public.cook_diffs where cook_id = :'c2'), 0, '沒有改動：寫一份空的差異');

-- 文字改過：不寫、放回佇列
select tests.login_as(:'alice');
select public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"body": "又改了。"}');
select tests.logout();
set local role service_role;
select is(public.complete_organize_cook(:'job1', jsonb_build_object(
  'text_hash', 'stale-hash', 'compared_to_cook_ids', '[]'::jsonb, 'changes', '[]'::jsonb, 'model', 'm')), 'requeued', '讀取後文字改過：requeued');
reset role;
select is((select count(*)::int from public.cook_diffs where cook_id = :'c1'), 0, '改過的不寫');
select is((select status from public.background_jobs where id = :'job1'), 'pending', '任務放回佇列');
select ok((select run_after > now() + interval '4 minutes' from public.background_jobs where id = :'job1'), '5 分鐘後再整理');

-- 字典 ID 不存在：丟錯，不寫
update public.background_jobs set status = 'running', locked_at = now(), run_after = now() where id = :'job1';
set local role service_role;
select throws_ok(format($$select public.complete_organize_cook(%L, %L::jsonb)$$, :'job1', jsonb_build_object(
  'text_hash', public.organize_cook_context(:'job1') ->> 'text_hash', 'compared_to_cook_ids', '[]'::jsonb,
  'changes', '[{"op": "add", "ingredientId": "no-such-thing", "label": "加蛋"}]'::jsonb, 'model', 'm')),
  '22023', 'invalid_dictionary_id', '字典沒有的 ID 不寫');

-- 沒有東西要寫：紀錄刪除之後任務直接完成
reset role;
select tests.login_as(:'alice');
select public.delete_cook(:'c1');
select tests.logout();
set local role service_role;
select is((public.organize_cook_context(:'job1') ->> 'empty')::boolean, true, '紀錄刪除：context 回空');
select is(public.complete_organize_cook(:'job1', null), 'skipped', '沒有東西要寫：skipped');
reset role;
select is((select status from public.background_jobs where id = :'job1'), 'done', '任務完成');

---------------------------------------------------------------------------
-- 認不出來時的通用菜名：只給後台統計，App 讀不到
---------------------------------------------------------------------------
select private.uuid_v7() as c_sug \gset
select private.uuid_v7() as v_sug \gset
insert into public.versions (id, user_id) values (:'v_sug', :'alice');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at)
  values (:'c_sug', :'alice', :'v_sug', '阿嬤的神秘料理', '2026-11-01', 'published', now());

create function tests.run_organize(p_cook uuid, p_extra jsonb) returns text language plpgsql as $$
declare
  v_job uuid;
begin
  delete from public.background_jobs where dedupe_key = p_cook::text;
  insert into public.background_jobs (kind, dedupe_key, payload, status, attempts, locked_at)
    values ('organize_cook', p_cook::text, jsonb_build_object('cook_id', p_cook), 'running', 1, now())
    returning id into v_job;
  return public.complete_organize_cook(v_job, jsonb_build_object(
    'text_hash', public.organize_cook_context(v_job) ->> 'text_hash', 'compared_to_cook_ids', '[]'::jsonb,
    'changes', '[]'::jsonb, 'ai_distance', null, 'model', 'claude-sonnet-5-5') || p_extra);
end;
$$;

select is(tests.run_organize(:'c_sug', '{"dish_id": null, "suggested_name": "神秘燉菜"}'), 'done', '認不出來、帶通用菜名：寫得進去');
select is((select name from private.version_suggested_names where version_id = :'v_sug'), '神秘燉菜', '記下通用菜名');
select tests.run_organize(:'c_sug', '{"dish_id": null, "suggested_name": "神秘湯品"}');
select is((select name from private.version_suggested_names where version_id = :'v_sug'), '神秘湯品', '再整理一次：換成新的');
select is(tests.run_organize(:'c_sug', '{"dish_id": null}'), 'done', '沒有這個欄位的舊格式照樣接受');
select is((select count(*)::int from private.version_suggested_names where version_id = :'v_sug'), 0, '這次沒有通用菜名：舊的拿掉');
select tests.run_organize(:'c_sug', '{"dish_id": "lu-rou-fan", "suggested_name": "不該記"}');
select is((select count(*)::int from private.version_suggested_names where version_id = :'v_sug'), 0, '版本有一道菜時不寫');
select throws_ok(format($$select tests.run_organize(%L, '{"suggested_name": "一二三四五六七八九十多"}')$$, :'c_sug'), '22023', null, '超過 10 字資料庫擋下');

select tests.login_as(:'alice');
select throws_ok($$select * from private.version_suggested_names$$, '42501', null, '作者自己也讀不到通用菜名');
select tests.logout();
select tests.login_as(:'bob');
select throws_ok($$select * from private.version_suggested_names$$, '42501', null, '別人讀不到通用菜名');
select tests.logout();

select * from finish();
rollback;
