-- 2-131 菜名比對補漏洞（16〈菜名的結尾比對〉、complete_organize_cook、rematch_dishes、requeue_unmatched_cooks）：
-- 英文從完整的字開始、括號與符號切段、通用菜名再查一次字典、舊紀錄重新整理一次
begin;
select plan(54);

---------------------------------------------------------------------------
-- 英文結尾要從完整的字開始
---------------------------------------------------------------------------
select is(private.match_dish_suffix('Pancake'), null, 'Pancake 不是蛋糕');
select is(private.match_dish_suffix('My Pancake'), null, '前面有別的字也一樣');
select is(private.match_dish_suffix('Carrot Cake'), 'cake', '完整的字照樣對得到');
select is(private.match_dish_suffix('Basque Cheesecake'), 'basque-cheesecake', '比對詞跨過空白，取最長的');
select is(private.match_dish_suffix('抹茶cake'), 'cake', '中文後面直接接英文：是字的開頭');

---------------------------------------------------------------------------
-- 去掉括號、依符號切段
---------------------------------------------------------------------------
select is(private.match_dish_suffix('番茄炒蛋(少油版)'), 'tomato-egg', '半形括號');
select is(private.match_dish_suffix('鬆餅（無泡打粉）'), 'pancakes', '全形括號');
select is(private.match_dish_suffix('【週末】紅燒肉'), 'red-braised-pork', '方頭括號');
select is(private.match_dish_suffix('番茄炒蛋（配蛋花湯）'), 'tomato-egg', '括號裡的菜不算');
select is(private.match_dish_suffix('番茄（牛）炒蛋'), 'tomato-egg', '括號在菜名中間：拿掉後接起來看');
select is(private.match_dish_suffix('晚餐（滷肉飯）'), 'lu-rou-fan', '括號外面沒有菜名才看裡面');
select is(private.match_dish_suffix('晚餐（滷肉飯、三杯雞）'), null, '括號裡有兩道：當沒對到');
select is(private.match_dish_suffix('巴斯克起司蛋糕，一個盆子就完成'), 'basque-cheesecake', '依標點切段');
select is(private.match_dish_suffix('蔥油餅-冷凍麵皮版'), 'scallion-pancake', '依連字號切段');
select is(private.match_dish_suffix('EP.12 蔥爆牛肉｜快炒店的味道'), 'scallion-beef', '依直線切段');
select is(private.match_dish_suffix('肉粥（少油）'), 'century-egg-congee', '去掉括號後整段完全相同：兩個字的別名也算');
select is(private.match_dish_suffix('滷肉飯＋三杯雞'), null, '兩道：當沒對到');
select is(private.match_dish_suffix('三杯雞、炒高麗菜、玉米濃湯'), null, '三道：當沒對到');
select is(private.match_dish_suffix('番茄炒蛋｜蕃茄炒蛋'), 'tomato-egg', '兩段是同一道：算一道');
select is(private.match_dish_suffix('滷肉飯 v3'), 'lu-rou-fan', '結尾對不到再依空白切');
select is(private.match_dish_suffix('三杯雞 Three Cup Chicken'), 'three-cup-chicken', '中英並列');
select is(private.match_dish_suffix('chocolate cake recipe'), null, '英文字之間的空白不切');

-- 原本對的不變
select is(private.match_dish_suffix('提拉米蘇 起司蛋糕'), 'cheese-cake', '空白隔開的兩道：照舊取結尾');
select is(private.match_dish_suffix('戚風-蛋糕'), 'chiffon-cake', '比對詞跨過符號：不切開');
select is(private.match_dish_suffix('蕃茄🍅炒蛋'), 'tomato-egg', '表情符號不切段');
select is(private.match_dish_suffix('香菇 肉粥'), null, '依空白切的不看兩個字的別名');
select is(private.match_dish_suffix('（）！'), null, '只有符號');
select is(private.match_dish_suffix(null), null, 'null');

---------------------------------------------------------------------------
-- 寫回：通用菜名再查一次字典
---------------------------------------------------------------------------
select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'alice'::uuid, :'bob'::uuid), greatest(:'alice'::uuid, :'bob'::uuid), 'accepted', :'alice', 'invite', now());

insert into public.dishes (id, origin, name, aliases, match_terms, deprecated) values
  ('zz-gone', 'dictionary', '消失測試凍', '{}', private.match_terms('消失測試凍', '{}'), true);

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
create function tests.dish_of(p_version uuid) returns text language sql as $$
  select coalesce(v.dish_id || ':' || v.dish_matched_by, 'none') from public.versions v where v.id = p_version;
$$;

select private.uuid_v7() as v_name \gset
select private.uuid_v7() as v_name_branch \gset
select private.uuid_v7() as v_suffix \gset
select private.uuid_v7() as c_name \gset
select private.uuid_v7() as c_suffix \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by) values
  (:'v_name', :'alice', null, null), (:'v_suffix', :'alice', 'cake', 'suffix');
insert into public.versions (id, user_id, label, branched_from_version_id) values (:'v_name_branch', :'alice', '少糖版', :'v_name');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_name', :'alice', :'v_name', '黑黑的那一鍋', '2026-11-01', 'published', now()),
  (:'c_suffix', :'alice', :'v_suffix', '神奇蛋糕', '2026-11-01', 'published', now());

select tests.run_organize(:'c_name', '{"dish_id": null, "suggested_name": "黑黑滷肉飯"}');
select is(tests.dish_of(:'v_name'), 'none', '通用菜名只有結尾像：不採用');
select is((select name from private.version_suggested_names where version_id = :'v_name'), '黑黑滷肉飯', '沒採用的照樣留著');
select tests.run_organize(:'c_name', '{"dish_id": null, "suggested_name": "消失測試凍"}');
select is(tests.dish_of(:'v_name'), 'none', '淘汰又沒有接替的不採用');
select is(tests.run_organize(:'c_name', '{"dish_id": null, "suggested_name": "魯肉飯"}'), 'done', '通用菜名是字典的別名');
select is(tests.dish_of(:'v_name'), 'lu-rou-fan:ai', '完全相同：採用，記 ai');
select is(tests.dish_of(:'v_name_branch'), 'lu-rou-fan:ai', '另開的版本一起');
select is((select dish_id from public.posts where id = :'c_name'), 'lu-rou-fan', '動態的 dish_id 一起');
select is((select count(*)::int from private.version_suggested_names where version_id = :'v_name'), 0, '採用後拿掉通用菜名');
select is((select title_dish from private.match_items where cook_id = :'c_name'), null, '「也想做」「做過」照舊不採用 AI 認的');
select tests.run_organize(:'c_suffix', '{"dish_id": null, "suggested_name": "滷肉飯"}');
select is(tests.dish_of(:'v_suffix'), 'cake:suffix', '結尾對到的：AI 回 null 時照舊保留');

---------------------------------------------------------------------------
-- 重新比對：已經有通用菜名的直接補
---------------------------------------------------------------------------
select private.uuid_v7() as v_old \gset
select private.uuid_v7() as v_old_branch \gset
select private.uuid_v7() as v_title \gset
select private.uuid_v7() as v_other \gset
select private.uuid_v7() as c_old \gset
select private.uuid_v7() as w_old \gset
insert into public.versions (id, user_id) values (:'v_old', :'alice'), (:'v_title', :'alice'), (:'v_other', :'alice');
insert into public.versions (id, user_id, label, branched_from_version_id) values (:'v_old_branch', :'alice', '快速版', :'v_old');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_old', :'alice', :'v_old', '媽媽那一味', '2026-11-01', 'published', now()),
  (private.uuid_v7(), :'alice', :'v_title', '三杯雞(電鍋)', '2026-11-01', 'published', now()),
  (private.uuid_v7(), :'alice', :'v_other', '謎之鍋物料理', '2026-11-01', 'published', now());
insert into public.wishes (id, user_id, title, source_cook_id) values (:'w_old', :'bob', '媽媽那一味', :'c_old');
insert into private.version_suggested_names (version_id, name) values
  (:'v_old', '滷肉飯'), (:'v_title', '滷肉飯'), (:'v_other', '清冰箱鍋');

select ok(private.rematch_dishes() > 0, '重新比對有補上');
select is(tests.dish_of(:'v_old'), 'lu-rou-fan:ai', '通用菜名完全等於字典名稱：補上，記 ai');
select is(tests.dish_of(:'v_old_branch'), 'lu-rou-fan:ai', '另開的版本一起補');
select is((select dish_id from public.wishes where id = :'w_old'), 'lu-rou-fan', '跟著它的想做一起');
select is(tests.dish_of(:'v_title'), 'three-cup-chicken:suffix', '菜名對得到的優先用菜名');
select is(tests.dish_of(:'v_other'), 'none', '通用菜名不在字典裡的維持空著');
select is(private.rematch_dishes(), 0, '再跑一次：沒有要寫的');

---------------------------------------------------------------------------
-- 舊紀錄重新整理一次
---------------------------------------------------------------------------
select private.uuid_v7() as v_re \gset
select private.uuid_v7() as v_done \gset
select private.uuid_v7() as c_re_deleted \gset
select private.uuid_v7() as c_re \gset
select private.uuid_v7() as c_re_second \gset
select private.uuid_v7() as c_done \gset
insert into public.versions (id, user_id) values (:'v_re', :'bob'), (:'v_done', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, deleted_at) values
  (:'c_re_deleted', :'bob', :'v_re', '看不出是什麼', '2026-11-01', 'published', now() - interval '3 days', now()),
  (:'c_re', :'bob', :'v_re', '看不出是什麼', '2026-11-01', 'published', now() - interval '2 days', null),
  (:'c_re_second', :'bob', :'v_re', '還是看不出來', '2026-11-02', 'published', now() - interval '1 day', null),
  (:'c_done', :'bob', :'v_done', '一樣看不出來', '2026-11-01', 'published', now(), null);
insert into public.cook_diffs (cook_id, data, model, computed_at) values
  (:'c_re', '{"schemaVersion": 1, "changes": []}', 'claude-sonnet-5-5', now() - interval '1 day'),
  (:'c_done', '{"schemaVersion": 1, "changes": []}', 'claude-sonnet-5-5', now() + interval '1 minute');
delete from public.background_jobs;

select is(private.requeue_unmatched_cooks(now()), 1, '只排沒對到、沒有通用菜名、之後還沒整理過的');
select is((select array_agg(dedupe_key) from public.background_jobs), array[:'c_re'], '一個版本一筆：第一筆還在的發佈紀錄');
select ok((select run_after > now() + interval '10 minutes' from public.background_jobs), '晚一點才跑，等部署完成');
select is(private.requeue_unmatched_cooks(now()), 0, '正在排隊的不重複');
select is((select count(*)::int from public.background_jobs), 1, '重跑後還是一筆');
update public.background_jobs set status = 'done';
update public.cook_diffs set computed_at = now() where cook_id = :'c_re';
select is(private.requeue_unmatched_cooks(now()), 0, '整理過了：帶同一個時間重跑不再排');

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok($$select private.requeue_unmatched_cooks(now())$$, '42501', null, 'App 不能重排整理');
select throws_ok($$select * from private.match_dish_ending('x')$$, '42501', null, 'App 不能呼叫結尾比對');
select tests.logout();
set local role service_role;
select throws_ok($$select private.requeue_unmatched_cooks(now())$$, '42501', null, 'service_role 也不能');
reset role;

select * from finish();
rollback;
