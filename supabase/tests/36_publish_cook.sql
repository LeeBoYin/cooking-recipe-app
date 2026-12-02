-- publish_cook 與菜名比對字典：發佈的條件、版本的衍生欄位、重送、想做、字典更新後重新比對（16 第三、五節）
begin;
select plan(49);

create function tests.error_of(p_sql text)
returns text
language plpgsql
as $$
declare
  v_state text;
  v_msg text;
  v_detail text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
  return v_state || ': ' || v_msg || coalesce(' / ' || v_detail, '');
end;
$$;
grant execute on function tests.error_of(text) to authenticated;

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c3 \gset
select private.uuid_v7() as c4 \gset
select private.uuid_v7() as c5 \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as v1 \gset
select private.uuid_v7() as v2 \gset
select private.uuid_v7() as v3 \gset
select private.uuid_v7() as v_branch \gset
select private.uuid_v7() as v_base \gset
select private.uuid_v7() as v_unmatched \gset
select private.uuid_v7() as v_unmatched_branch \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
select private.uuid_v7() as p5 \gset
select private.uuid_v7() as p6 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w_bob \gset
select private.uuid_v7() as c_disc \gset
select 'aglio-olio' as dish \gset
select name as dish_name from public.dishes where id = 'aglio-olio' \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p1'), (:'p2'), (:'p3'), (:'p4'), (:'p5'), (:'p6')) t (p), (values (''), ('_feed'), ('_thumb')) x (s);

-- 一道淘汰的菜：比對到它要跟著 replaced_by 走到現行的
insert into public.dishes (id, origin, name, aliases, match_terms, deprecated, replaced_by) values
  ('zz-old-dish', 'dictionary', '舊菜名測試', '{}', private.match_terms('舊菜名測試', '{}'), true, :'dish');

select is(private.match_dish(:'dish_name'), :'dish', 'match_dish：名稱完全相同');
select is(private.match_dish('AGLIO  e  Olio'), :'dish', 'match_dish：別名、英文大小寫與空白不計');
select is(private.match_dish('舊菜名測試'), :'dish', 'match_dish：淘汰的跟著 replaced_by');
select is(private.match_dish('我家的怪菜'), null, 'match_dish：對不到回 null');
select is(private.match_dish('  '), null, 'match_dish：空字串回 null');

-- 草稿：每一筆有版本與一張照片
select tests.login_as(:'alice');
select public.save_cook(:'c1', null, jsonb_build_object('title', '  AGLIO e olio '), format('{"id": "%s", "new": true}', :'v1')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p1')::jsonb);

---------------------------------------------------------------------------
-- 發佈的條件
---------------------------------------------------------------------------
select public.save_cook(:'c_pub', null, '{}');
select is(tests.error_of(format($$select public.publish_cook('%s')$$, :'c_pub')), '23514: cook_incomplete / title,version,photos', '什麼都沒有：三樣都缺');
select public.save_cook(:'c_pub', (select updated_at from public.cooks where id = :'c_pub'), '{"title": "有菜名"}',
  format('{"id": "%s", "new": true}', :'v3')::jsonb);
select is(tests.error_of(format($$select public.publish_cook('%s')$$, :'c_pub')), '23514: cook_incomplete / photos', '只缺照片');
select is((select status from public.cooks where id = :'c_pub'), 'draft', '失敗的發佈沒改任何東西');
select throws_ok(format($$select public.publish_cook('%s')$$, private.uuid_v7()), 'P0002', 'cook_not_found', '紀錄不存在');

---------------------------------------------------------------------------
-- 發佈：版本的衍生欄位
---------------------------------------------------------------------------
select is((select status from public.publish_cook(:'c1')), 'published', '發佈');
select isnt((select published_at from public.cooks where id = :'c1'), null, '填 published_at');
select is((select dish_id from public.versions where id = :'v1'), :'dish', '第一筆：菜名比對字典，填 dish_id');
select is((select dish_matched_by from public.versions where id = :'v1'), 'dictionary', 'dish_matched_by 是 dictionary');
select is((select venue_user_id from public.versions where id = :'v1'), :'alice'::uuid, '場地：沒有接著做就是自己');
select is((select continued_from_cook_id from public.versions where id = :'v1'), null, '階段一沒有接著做');

select is((select published_at from public.publish_cook(:'c1')), (select published_at from public.cooks where id = :'c1'), '重送：已經發佈的直接回傳');

-- 同一個版本的第二筆：不重算 dish_id
select public.save_cook(:'c2', null, '{"title": "完全不一樣的名字"}', format('{"id": "%s"}', :'v1')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p2')::jsonb);
select public.publish_cook(:'c2');
select is((select dish_id from public.versions where id = :'v1'), :'dish', '第二筆發佈不改版本的 dish_id');

-- 另開的版本：從原版帶 dish_id，不用自己的菜名比
select public.save_cook(:'c3', null, '{"title": "快速版的菜名完全不同"}',
  format('{"id": "%s", "new": true, "label": "快速版", "branched_from": "%s"}', :'v_branch', :'v1')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p3')::jsonb);
select public.publish_cook(:'c3');
select is((select dish_id from public.versions where id = :'v_branch'), :'dish', '另開的版本從原版帶 dish_id');
select is((select dish_matched_by from public.versions where id = :'v_branch'), 'dictionary', 'dish_matched_by 一起帶');

-- 對不到字典
select public.save_cook(:'c4', null, '{"title": "我家的怪菜"}', format('{"id": "%s", "new": true}', :'v2')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p4')::jsonb);
select public.publish_cook(:'c4');
select is((select dish_id from public.versions where id = :'v2'), null, '對不到字典：dish_id 空著');
select is((select dish_matched_by from public.versions where id = :'v2'), null, '沒有 dish_id 就沒有 dish_matched_by');
select is((select venue_user_id from public.versions where id = :'v2'), :'alice'::uuid, '對不到也算場地');

---------------------------------------------------------------------------
-- 比對 updated_at、別人的草稿、想做
---------------------------------------------------------------------------
select public.save_cook(:'c5', null, '{"title": "炒青菜"}', format('{"id": "%s"}', :'v2')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p5')::jsonb);
select throws_ok(format($$select public.publish_cook('%s', '%s')$$, :'c5', (select updated_at - interval '1 second' from public.cooks where id = :'c5')),
  'P0001', 'cook_conflict', '帶了 updated_at、不一致就拒絕');

select tests.logout();
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_bob', :'bob', '鮑伯的草稿', '2026-11-20');
insert into public.wishes (id, user_id, title) values
  (:'w1', :'alice', '想做的炒青菜'), (:'w2', :'alice', '想做的湯'), (:'w3', :'alice', '想做的蛋'), (:'w_bob', :'bob', '鮑伯的想做');
select tests.login_as(:'alice');
select throws_ok(format($$select public.publish_cook('%s')$$, :'c_bob'), 'P0002', 'cook_not_found', '不能發佈別人的草稿');

-- 想做：草稿的 wish_id 在 save_cook 設定，發佈時依它標記
select throws_ok(format($$select public.save_cook('%s', '%s', '{"wish_id": "%s"}')$$, :'c5', (select updated_at from public.cooks where id = :'c5'), :'w_bob'),
  'P0002', 'wish_not_found', '不能把別人的想做寫進自己的草稿');
select throws_ok(format($$select public.save_cook('%s', '%s', jsonb_build_object('wish_id', '%s'))$$, :'c5', (select updated_at from public.cooks where id = :'c5'), private.uuid_v7()),
  'P0002', 'wish_not_found', '想做不存在也一樣');
select is((select wish_id from public.cooks where id = :'c5'), null, '被拒絕後草稿沒有 wish_id');
select is((select wish_id from public.save_cook(:'c5', (select updated_at from public.cooks where id = :'c5'), format('{"wish_id": "%s"}', :'w1')::jsonb)), :'w1'::uuid, '草稿記住從哪一筆想做開始的');
select is((select wish_id from public.save_cook(:'c5', (select updated_at from public.cooks where id = :'c5'), '{"body": "重新打開草稿再寫"}')), :'w1'::uuid, '之後的存檔沒帶 wish_id：不動');
select is((select cooked_cook_id from public.wishes where id = :'w1'), null, '發佈前想做還沒標');
select is((select status from public.publish_cook(:'c5')), 'published', '發佈');
select is((select cooked_cook_id from public.wishes where id = :'w1'), :'c5'::uuid, '想做標成做出來了');
select is((select wish_id from public.cooks where id = :'c5'), :'w1'::uuid, '紀錄留著 wish_id');

-- 想做在草稿存好之後被刪除：發佈整個復原；把草稿的 wish_id 清掉就能發佈
select public.save_cook(:'c_pub', (select updated_at from public.cooks where id = :'c_pub'), format('{"wish_id": "%s"}', :'w2')::jsonb, null,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p6')::jsonb);
select public.delete_wish(:'w2');
select throws_ok(format($$select public.publish_cook('%s')$$, :'c_pub'), 'P0002', 'wish_not_found', '想做已刪除：發佈失敗');
select is((select status from public.cooks where id = :'c_pub'), 'draft', '失敗後還是草稿');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"wish_id": "%s"}')$$, :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'w2'),
  'P0002', 'wish_not_found', '已刪除的想做不能再寫進草稿');
select is((select wish_id from public.save_cook(:'c_pub', (select updated_at from public.cooks where id = :'c_pub'), '{"wish_id": null}')), null, 'wish_id 帶 null 是清掉');
select is((select status from public.publish_cook(:'c_pub')), 'published', '清掉之後可以發佈');
select is((select cooked_cook_id from public.wishes where id = :'w2'), null, '已刪除的想做沒被標記');

-- 丟棄草稿不影響想做
select public.save_cook(:'c_disc', null, format('{"title": "丟掉的草稿", "wish_id": "%s"}', :'w3')::jsonb);
select lives_ok(format($$select public.delete_cook('%s')$$, :'c_disc'), '丟棄草稿');
select is((select count(*)::int from public.wishes where id = :'w3' and deleted_at is null and cooked_cook_id is null), 1, '想做原封不動');

---------------------------------------------------------------------------
-- 字典更新後，還沒有 dish_id 的版本重新比對
---------------------------------------------------------------------------
select tests.logout();
-- v_unmatched：原版，第一筆的菜名現在還對不到；v_unmatched_branch：它另開的版本
insert into public.versions (id, user_id) values (:'v_unmatched', :'alice');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (private.uuid_v7(), :'alice', :'v_unmatched', '新增進字典的菜', '2026-11-01', 'published', now());
insert into public.versions (id, user_id, label, branched_from_version_id) values (:'v_unmatched_branch', :'alice', '快速版', :'v_unmatched');
select is(private.rematch_unmatched_versions(), 0, '字典沒變：沒有可補的');
insert into public.dishes (id, origin, name, aliases, match_terms) values
  ('zz-new-dish', 'dictionary', '新增進字典的菜', '{}', private.match_terms('新增進字典的菜', '{}'));
select is(private.rematch_unmatched_versions(), 2, '字典新增了：原版與另開的版本都補上');
select is((select dish_id from public.versions where id = :'v_unmatched'), 'zz-new-dish', '原版補上 dish_id');
select is((select dish_matched_by from public.versions where id = :'v_unmatched'), 'dictionary', '補上的是 dictionary');
select is((select dish_id from public.versions where id = :'v_unmatched_branch'), 'zz-new-dish', '另開的版本跟著原版');
select is((select dish_id from public.versions where id = :'v2'), null, '還是對不到的維持空著');

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select throws_ok(format($$select public.publish_cook('%s')$$, :'c2'), '42501', null, '沒登入不能發佈');
select tests.login_as(:'alice');
select throws_ok($$select private.match_dish('x')$$, '42501', null, 'match_dish 不開放給 App');
select tests.logout();

select * from finish();
rollback;
