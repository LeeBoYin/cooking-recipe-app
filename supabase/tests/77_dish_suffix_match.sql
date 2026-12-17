-- 2-41 菜名更容易對到一道菜：結尾比對（private.match_dish_suffix）、publish_cook 與 add_wish、想做跟著來源版本、
-- 字典更新後重新比對、organize_cook_context 的候選、complete_organize_cook 改掉 suffix（16 第三、五節；03〈程式再檢查一次〉）
begin;
select plan(49);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at) values
  (least(:'alice'::uuid, :'bob'::uuid), greatest(:'alice'::uuid, :'bob'::uuid), 'accepted', :'alice', 'invite', now());

---------------------------------------------------------------------------
-- 結尾比對
---------------------------------------------------------------------------
select is(private.match_dish_suffix('抹茶提拉米蘇'), 'tiramisu', '結尾對到');
select is(private.match_dish_suffix('白蘭地風味牛肉咖哩飯'), 'japanese-curry-rice', '前面是口味、做法也對得到');
select is(private.match_dish_suffix('照燒雞肉炒麵'), 'stir-fried-noodles', '正式名稱兩個字也算');
select is(private.match_dish_suffix('提拉米蘇起司蛋糕'), 'cheese-cake', '菜名裡有兩道時取結尾那一道');
select is(private.match_dish_suffix('抹茶 提拉米蘇！🍰（）'), 'tiramisu', '空白、表情符號與標點不計');
select is(private.match_dish_suffix('香菇肉粥'), null, '兩個字的別名不算（肉粥不是皮蛋瘦肉粥）');
select is(private.match_dish('肉粥'), 'century-egg-congee', '整個菜名就是兩個字的別名：完全相同照樣算');
select is(private.match_dish_suffix('提拉米蘇口味'), null, '只看結尾，出現在前面不算');
select is(private.match_dish_suffix('我家的怪菜'), null, '對不到回 null');
select is(private.match_dish_suffix('櫛瓜番茄蘆筍烘蛋'), 'frittata', '通稱接得住：櫛瓜番茄蘆筍烘蛋是烘蛋');
select is(private.match_dish('番茄炒蛋'), 'tomato-egg', '較具體的菜照舊：番茄炒蛋');
select is(private.match_dish_suffix('阿嬤的番茄炒蛋'), 'tomato-egg', '結尾取最長的，不被「炒蛋」搶走');
select is(private.match_dish_suffix('🍰！'), null, '只有表情符號回 null');

insert into public.dishes (id, origin, name, aliases, match_terms, deprecated, replaced_by) values
  ('zz-long', 'dictionary', '測試派', '{超級測試派}', private.match_terms('測試派', '{超級測試派}'), false, null),
  ('zz-longer', 'dictionary', '特大號超級測試派', '{}', private.match_terms('特大號超級測試派', '{}'), false, null),
  ('zz-old', 'dictionary', '古早測試糕', '{}', private.match_terms('古早測試糕', '{}'), true, 'zz-long'),
  ('zz-gone', 'dictionary', '消失測試凍', '{}', private.match_terms('消失測試凍', '{}'), true, null);
select is(private.match_dish_suffix('我的特大號超級測試派'), 'zz-longer', '取最長的比對詞');
select is(private.match_dish_suffix('阿嬤的古早測試糕'), 'zz-long', '淘汰的跟著 replaced_by');
select is(private.match_dish_suffix('阿嬤的消失測試凍'), null, '淘汰又沒有接替的不算');

---------------------------------------------------------------------------
-- publish_cook：完全相同優先，對不到再看結尾
---------------------------------------------------------------------------
select private.uuid_v7() as c_exact \gset
select private.uuid_v7() as c_suffix \gset
select private.uuid_v7() as c_two \gset
select private.uuid_v7() as c_none \gset
select private.uuid_v7() as v_exact \gset
select private.uuid_v7() as v_suffix \gset
select private.uuid_v7() as v_two \gset
select private.uuid_v7() as v_none \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p1'), (:'p2'), (:'p3'), (:'p4')) t (p), (values (''), ('_feed'), ('_thumb')) x (s);

select tests.login_as(:'alice');
select public.save_cook(:'c_exact', null, '{"title": "提拉米蘇"}', format('{"id": "%s", "new": true}', :'v_exact')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p1')::jsonb);
select public.save_cook(:'c_suffix', null, '{"title": "抹茶提拉米蘇"}', format('{"id": "%s", "new": true}', :'v_suffix')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p2')::jsonb);
select public.save_cook(:'c_two', null, '{"title": "提拉米蘇起司蛋糕"}', format('{"id": "%s", "new": true}', :'v_two')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p3')::jsonb);
select public.save_cook(:'c_none', null, '{"title": "我家的怪菜"}', format('{"id": "%s", "new": true}', :'v_none')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p4')::jsonb);
select public.publish_cook(:'c_exact');
select public.publish_cook(:'c_suffix');
select public.publish_cook(:'c_two');
select public.publish_cook(:'c_none');
select throws_ok($$select private.match_dish_suffix('x')$$, '42501', null, 'match_dish_suffix 不開放給 App');
select tests.logout();

select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_exact'), 'tiramisu:dictionary', '完全相同優先，記 dictionary');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_suffix'), 'tiramisu:suffix', '結尾對到的記 suffix');
select is((select dish_id from public.posts where id = :'c_suffix'), 'tiramisu', '動態的 dish_id 一起');
select is((select dish_id from public.versions where id = :'v_none'), null, '對不到的維持空著');

---------------------------------------------------------------------------
-- add_wish：沒有一道菜時照菜名比對；有來源版本的用來源的
---------------------------------------------------------------------------
select private.uuid_v7() as a1 \gset
select private.uuid_v7() as w_url \gset
select private.uuid_v7() as w_exact \gset
select private.uuid_v7() as w_none \gset
select private.uuid_v7() as w_src \gset
select private.uuid_v7() as w_follow \gset
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'a1', 'web:example.com/suffix', 'https://example.com/suffix', 'article', 'example.com', 'ok');

select tests.login_as(:'bob');
select is((select dish_id from public.add_wish(:'w_url', '免烤抹茶提拉米蘇', null, :'a1')), 'tiramisu', '從網址收進來的想做照菜名對到一道菜');
select is((select dish_id from public.add_wish(:'w_exact', '肉粥')), 'century-egg-congee', '想做完全相同也對得到');
select is((select dish_id from public.add_wish(:'w_none', '阿嬤的私房味')), null, '對不到的想做維持空著');
select is((select dish_id from public.add_wish(:'w_src', '怪怪的起司蛋糕', null, null, null, :'c_suffix')), 'tiramisu',
  '從朋友的紀錄收進來：來源版本有一道菜就用它，不看菜名');
select is((select dish_id from public.add_wish(:'w_follow', '朋友的炒麵', null, null, null, :'c_none', true)), 'stir-fried-noodles',
  '來源版本沒有一道菜：照菜名比對');
select tests.logout();

update public.versions set dish_id = 'lu-rou-fan', dish_matched_by = 'ai' where id = :'v_none';
select is((select dish_id from public.wishes where id = :'w_follow'), 'lu-rou-fan', '來源版本之後有了一道菜，想做跟著它');
select is((select dish_id from public.posts where id = :'w_follow'), 'lu-rou-fan', '分享出去的想做，動態的 dish_id 一起');
select is((select dish_id from public.wishes where id = :'w_url'), 'tiramisu', '其他想做不受影響');

---------------------------------------------------------------------------
-- 字典更新後重新比對：版本與想做
---------------------------------------------------------------------------
select private.uuid_v7() as v_re \gset
select private.uuid_v7() as v_re_branch \gset
select private.uuid_v7() as v_stale \gset
select private.uuid_v7() as c_stale \gset
select private.uuid_v7() as w_re \gset
select private.uuid_v7() as w_stale \gset
insert into public.versions (id, user_id) values (:'v_re', :'alice');
insert into public.versions (id, user_id, label, branched_from_version_id) values (:'v_re_branch', :'alice', '快速版', :'v_re');
insert into public.versions (id, user_id) values (:'v_stale', :'alice');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (private.uuid_v7(), :'alice', :'v_re', '手工月光餅乾球', '2026-11-01', 'published', now()),
  (:'c_stale', :'alice', :'v_stale', '看不出是什麼', '2026-11-01', 'published', now());
-- 以前收的想做：一則菜名現在才對得到；一則來源版本後來才有一道菜（那時還沒有跟著的機制）
insert into public.wishes (id, user_id, title) values (:'w_re', :'bob', '週末的月光餅乾球');
update public.versions set dish_id = 'lu-rou-fan', dish_matched_by = 'ai' where id = :'v_stale';
insert into public.wishes (id, user_id, title, source_cook_id) values (:'w_stale', :'bob', '提拉米蘇', :'c_stale');

insert into public.dishes (id, origin, name, aliases, match_terms) values
  ('zz-moon', 'dictionary', '月光餅乾球', '{}', private.match_terms('月光餅乾球', '{}'));
select ok(private.rematch_dishes() >= 4, '重新比對回傳補上的筆數');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_re'), 'zz-moon:suffix', '版本的結尾對到：補上並記 suffix');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_re_branch'), 'zz-moon:suffix', '另開的版本跟著原版');
select is((select dish_id from public.wishes where id = :'w_re'), 'zz-moon', '還沒有一道菜的想做一起比對');
select is((select dish_id from public.wishes where id = :'w_stale'), 'lu-rou-fan', '有來源版本的想做跟著來源，不用自己的菜名');
select is((select dish_id from public.wishes where id = :'w_none'), null, '還是對不到的想做維持空著');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_exact'), 'tiramisu:dictionary', '重算結果一樣的不寫');

---------------------------------------------------------------------------
-- organize_cook_context：suffix 的版本照樣送候選
---------------------------------------------------------------------------
update public.background_jobs set run_after = now() where kind = 'organize_cook';
set local role service_role;
select public.claim_background_jobs('organize_cook', 10);
reset role;
select id as job_two from public.background_jobs where dedupe_key = :'c_two' \gset
select id as job_suffix from public.background_jobs where dedupe_key = :'c_suffix' \gset
select id as job_exact from public.background_jobs where dedupe_key = :'c_exact' \gset

set local role service_role;
select is(public.organize_cook_context(:'job_two') ->> 'has_dish', 'false', 'context：suffix 的版本還要認一道菜');
select is(public.organize_cook_context(:'job_two') #>> '{dishes,0,id}', 'cheese-cake', 'context：第一個是結尾對到的');
select is(public.organize_cook_context(:'job_two') #>> '{dishes,1,id}', 'tiramisu', 'context：再來是菜名裡出現的其他菜');
select ok(jsonb_array_length(public.organize_cook_context(:'job_two') -> 'dishes') <= 10, 'context：最多 10 道');
select is(public.organize_cook_context(:'job_exact') ->> 'has_dish', 'true', 'context：dictionary 的版本不用認');
select is(public.organize_cook_context(:'job_exact') -> 'dishes', '[]'::jsonb, 'context：dictionary 的版本不送候選');
reset role;

---------------------------------------------------------------------------
-- complete_organize_cook：AI 選了另一道才改掉 suffix
---------------------------------------------------------------------------
create function tests.organize_result(p_job uuid, p_dish text) returns text language sql as $$
  select public.complete_organize_cook(p_job, jsonb_build_object(
    'text_hash', public.organize_cook_context(p_job) ->> 'text_hash', 'compared_to_cook_ids', '[]'::jsonb,
    'changes', '[]'::jsonb, 'ai_distance', null, 'model', 'claude-sonnet-5-5', 'dish_id', p_dish));
$$;

-- 另開的版本跟著原版一起改
select private.uuid_v7() as v_two_branch \gset
insert into public.versions (id, user_id, dish_id, dish_matched_by, label, branched_from_version_id)
  values (:'v_two_branch', :'alice', 'cheese-cake', 'suffix', '少糖版', :'v_two');
select private.uuid_v7() as w_two \gset
insert into public.wishes (id, user_id, title, dish_id, source_cook_id) values (:'w_two', :'bob', '提拉米蘇起司蛋糕', 'cheese-cake', :'c_two');

select tests.organize_result(:'job_two', 'tiramisu');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_two'), 'tiramisu:ai', 'AI 選了另一道：改掉 suffix，記 ai');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_two_branch'), 'tiramisu:ai', '另開的版本一起改');
select is((select dish_id from public.posts where id = :'c_two'), 'tiramisu', '動態的 dish_id 一起改');
select is((select dish_id from public.wishes where id = :'w_two'), 'tiramisu', '從這筆收進來的想做跟著改');

select tests.organize_result(:'job_suffix', null);
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_suffix'), 'tiramisu:suffix', 'AI 回 null：保留結尾對到的');

select tests.organize_result(:'job_exact', 'cheese-cake');
select is((select dish_id || ':' || dish_matched_by from public.versions where id = :'v_exact'), 'tiramisu:dictionary', '不改 dictionary 的');

-- AI 選了同一道：不用改，仍然是 suffix
update public.background_jobs set status = 'running', locked_at = now() where id = :'job_suffix';
select tests.organize_result(:'job_suffix', 'tiramisu');
select is((select dish_matched_by from public.versions where id = :'v_suffix'), 'suffix', 'AI 選了同一道：不改');

select * from finish();
rollback;
