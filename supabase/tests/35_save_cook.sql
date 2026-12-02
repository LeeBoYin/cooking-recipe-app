-- save_cook：新增與更新草稿、updated_at 比對、版本、照片清單、參考清單（16 第五節）
begin;
select plan(62);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as v_new \gset
select private.uuid_v7() as v_new2 \gset
select private.uuid_v7() as v_branch \gset
select private.uuid_v7() as v_base \gset
select private.uuid_v7() as v_bob \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p_bob \gset
select private.uuid_v7() as p_missing \gset
select private.uuid_v7() as a1 \gset
select private.uuid_v7() as a2 \gset

-- 模擬手機已經把三個尺寸傳完
insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'alice', :'p1'), (:'alice', :'p2'), (:'alice', :'p3'), (:'bob', :'p_bob')) t (u, p),
  (values (''), ('_feed'), ('_thumb')) x (s);

insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'a1', 'web:example.com/a', 'https://example.com/a', 'article', 'example.com', 'ok'),
  (:'a2', 'web:example.com/b', 'https://example.com/b', 'article', 'example.com', 'ok');

-- 已經有發佈紀錄的版本（另開的版本要從這種版本開出來）
insert into public.versions (id, user_id) values (:'v_base', :'alice'), (:'v_bob', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_pub', :'alice', :'v_base', '紅燒肉', '2026-11-20', 'published', now());

select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- 新增草稿
---------------------------------------------------------------------------
select is((select title from public.save_cook(:'c1', null, '{"title": "  番茄炒蛋 ", "body": "先炒蛋"}')), '番茄炒蛋', '新增草稿、菜名去頭尾空白');
select is((select status from public.cooks where id = :'c1'), 'draft', '新增的是草稿');
select is((select user_id from public.cooks where id = :'c1'), :'alice'::uuid, '作者是呼叫的人');
select is((select visibility from public.cooks where id = :'c1'), 'friends', '誰看得到沒帶時讀使用者設定');
select is((select cooked_on from public.cooks where id = :'c1'),
  (select (now() at time zone s.timezone)::date from public.user_settings s where s.user_id = :'alice'), '日期沒帶時是使用者時區的今天');
select lives_ok(format($$select public.save_cook('%s', null, '{"title": "番茄炒蛋", "body": "先炒蛋"}')$$, :'c1'), '新增重送（建立後沒動過）算成功');
select is((select count(*)::int from public.cooks where id = :'c1'), 1, '重送不會產生兩筆');

---------------------------------------------------------------------------
-- 更新：只送有改的欄位、比對 updated_at
---------------------------------------------------------------------------
select tests.logout();
select tests.login_as(:'alice');
select is((select body from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'),
  '{"title": "番茄\n炒蛋"}')), '先炒蛋', '沒送的欄位不動（body 還在）');
select is((select title from public.cooks where id = :'c1'), '番茄 炒蛋', '菜名裡的換行變成空白');
select lives_ok(format($$select public.save_cook('%s', '%s', '{"body": null, "visibility": "private", "distance": "tweak", "cooked_on": "2026-11-01"}')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1')), '送 null 是清掉');
select is((select body from public.cooks where id = :'c1'), null, 'body 清掉了');
select is((select visibility || '/' || distance || '/' || cooked_on from public.cooks where id = :'c1'), 'private/tweak/2026-11-01', '各欄位更新');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"title": "別處改的"}')$$,
  :'c1', (select updated_at - interval '1 second' from public.cooks where id = :'c1')),
  'P0001', 'cook_conflict', 'updated_at 不一致就拒絕');
select is((select title from public.cooks where id = :'c1'), '番茄 炒蛋', '拒絕後沒有被改');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"title": "不存在"}')$$, private.uuid_v7(), now()),
  'P0002', 'cook_not_found', '帶了 updated_at 卻找不到紀錄');

-- 建立之後改過，沒帶 updated_at 的重送要拒絕
select tests.logout();
alter table public.cooks disable trigger set_timestamps;
update public.cooks set updated_at = created_at + interval '1 minute' where id = :'c1';
alter table public.cooks enable trigger set_timestamps;
select tests.login_as(:'alice');
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "重送"}')$$, :'c1'),
  'P0001', 'cook_conflict', '紀錄建立後改過，不帶 updated_at 的重送拒絕');
select tests.logout();
alter table public.cooks disable trigger set_timestamps;
update public.cooks set updated_at = created_at where id = :'c1';
alter table public.cooks enable trigger set_timestamps;
select tests.login_as(:'alice');

-- 欄位格式
select throws_ok(format($$select public.save_cook('%s', null, '{"nope": 1}')$$, private.uuid_v7()), '22023', null, '不認得的欄位');
select throws_ok(format($$select public.save_cook('%s', null, '{"visibility": "public"}')$$, private.uuid_v7()), '22023', null, '可見範圍只有兩種');
select throws_ok(format($$select public.save_cook('%s', null, '{"cooked_on": "昨天"}')$$, private.uuid_v7()), '22023', null, '日期格式不對');
select throws_ok(format($$select public.save_cook('%s', null, jsonb_build_object('title', repeat('字', 41)))$$, private.uuid_v7()),
  '22001', null, '菜名超過 40 字');

-- 別人的紀錄與不存在一樣回覆
select tests.logout();
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_bob', :'bob', '鮑伯的草稿', '2026-11-20');
select tests.login_as(:'alice');
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "偷改"}')$$, :'c_bob'),
  'P0002', 'cook_not_found', '不能改別人的紀錄');

---------------------------------------------------------------------------
-- 版本
---------------------------------------------------------------------------
select lives_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true, "label": " 媽媽的做法 "}')$$, :'c2', :'v_new'), '接在新版本：建立版本列');
select is((select label from public.versions where id = :'v_new'), '媽媽的做法', '版本名稱去空白');
select is((select version_id from public.cooks where id = :'c2'), :'v_new'::uuid, '草稿接在新版本');
select is((select dish_id from public.versions where id = :'v_new'), null, '版本的 dish_id 到發佈才算');
select lives_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true}')$$, :'c2', :'v_new'), '新版本重送：略過');
select is((select count(*)::int from public.versions where user_id = :'alice' and id = :'v_new'), 1, '重送沒有多建版本');
select lives_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s"}')$$, :'c2', :'v_base'), '改接在自己現有的版本');
select is((select count(*)::int from public.versions where id = :'v_new'), 0, '原本空的新版本一起刪掉');
select throws_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s"}')$$, :'c2', :'v_bob'), 'P0002', 'version_not_found', '不能接在別人的版本');
select throws_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true}')$$, :'c2', :'v_bob'), 'P0002', 'version_not_found', '新版本的 ID 被別人用了');
select throws_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true, "branched_from": "%s"}')$$, :'c2', :'v_branch', :'v_base'),
  '23514', 'version_label_required', '另開的版本一定要有名字');
select lives_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true, "label": "快速版", "branched_from": "%s"}')$$, :'c2', :'v_branch', :'v_base'), '另開版本');
select is((select branched_from_version_id from public.versions where id = :'v_branch'), :'v_base'::uuid, '另開的版本指向原版');
select throws_ok(format($$select public.save_cook('%s', null, '{}', '{"id": "%s", "new": true, "label": "x", "branched_from": "%s"}')$$, :'c2', :'v_new2', :'v_bob'),
  'P0002', 'branch_source_invalid', '不能從別人的版本另開');

---------------------------------------------------------------------------
-- 照片清單（完整清單）
---------------------------------------------------------------------------
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, '[
  {"id": "%s", "width": 1600, "height": 1200, "caption": "備料"},
  {"id": "%s", "width": 1200, "height": 1600},
  {"id": "%s", "width": 1600, "height": 1200, "taken_at": "2026-11-20T10:00:00Z"}]')$$, :'c1', :'p1', :'p2', :'p3'), '建立三張照片');
select is((select array_agg(id order by sort_order) from public.photos where owner_id = :'c1'), array[:'p1', :'p2', :'p3']::uuid[], '順序依清單');
select is((select thumb_path from public.photos where id = :'p1'), format('users/%s/%s_thumb.webp', :'alice', :'p1'), '路徑由 ID 算出來');
select is((select caption from public.photos where id = :'p1'), '備料', '標註存起來');

select lives_ok(format($$select public.save_cook('%s', null, '{}', null, '[
  {"id": "%s", "width": 1200, "height": 1600},
  {"id": "%s", "width": 1600, "height": 1200, "caption": null}]')$$, :'c1', :'p3', :'p1'), '換順序並拿掉一張');
select is((select array_agg(id order by sort_order) from public.photos where owner_id = :'c1'), array[:'p3', :'p1']::uuid[], '清單裡的留下、順序更新，不在清單的刪掉');
select is((select caption from public.photos where id = :'p1'), null, '標註更新');
select lives_ok(format($$select public.save_cook('%s', null, '{"title": "沒動照片"}', null, null)$$, :'c1'), 'p_photos 是 null：不動');
select is((select count(*)::int from public.photos where owner_id = :'c1'), 2, '照片沒被動');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, jsonb_build_array(jsonb_build_object('id', '%s', 'width', 100, 'height', 100)))$$, :'c1', :'p_missing'),
  '23503', null, '檔案還沒上傳不能建立');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$, :'c1', :'p_bob'),
  '23503', null, '別人的檔案不算數（路徑由自己的 ID 算出來）');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, (select jsonb_agg(jsonb_build_object('id', private.uuid_v7(), 'width', 100, 'height', 100)) from generate_series(1, 11)))$$, :'c1'),
  '23514', 'photo_limit_reached', '超過 10 張');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, '[{"id": "%s", "width": 100, "height": 100}, {"id": "%s", "width": 100, "height": 100}]')$$, :'c1', :'p1', :'p1'),
  '22023', null, '清單裡的照片 ID 重複');
select is((select count(*)::int from public.photos where owner_id = :'c1'), 2, '失敗的呼叫整個復原');
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, '[]')$$, :'c1'), '空清單是全部拿掉');
select is((select count(*)::int from public.photos where owner_id = :'c1'), 0, '照片都拿掉了');

---------------------------------------------------------------------------
-- 參考清單（完整清單，階段一只有 ancestor）
---------------------------------------------------------------------------
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "ancestor", "ancestor_id": "%s"}, {"kind": "ancestor", "ancestor_id": "%s"}]')$$, :'c1', :'a1', :'a2'), '加兩個連結');
select is((select count(*)::int from public.cook_sources where cook_id = :'c1'), 2, '兩筆來源');
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "ancestor", "ancestor_id": "%s"}]')$$, :'c1', :'a2'), '換成只剩一個');
select is((select array_agg(ancestor_id) from public.cook_sources where cook_id = :'c1'), array[:'a2']::uuid[], '只剩 a2');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "ancestor", "ancestor_id": "%s"}]')$$, :'c1', private.uuid_v7()),
  'P0002', 'ancestor_not_found', '祖先不存在');
select throws_ok(format($$select public.save_cook('%s', null, '{}', null, null, '[{"kind": "continue", "source_cook_id": "%s"}]')$$, :'c1', :'c_pub'),
  '22023', 'source_kind_not_supported', '階段一還沒有 continue 來源');
select lives_ok(format($$select public.save_cook('%s', null, '{}', null, null, null)$$, :'c1'), 'p_sources 是 null：不動');
select is((select count(*)::int from public.cook_sources where cook_id = :'c1'), 1, '來源沒被動');

---------------------------------------------------------------------------
-- 已發佈的不能用 save_cook 改；沒登入、帳號停用都不行
---------------------------------------------------------------------------
select throws_ok(format($$select public.save_cook('%s', null, '{"title": "改"}')$$, :'c_pub'), '23514', 'cook_not_draft', '已發佈的紀錄要用 update_cook');
select tests.logout();

select throws_ok($$select public.save_cook(private.uuid_v7(), null, '{}')$$, '42501', null, '沒登入不能呼叫');
update public.user_profiles set status = 'suspended' where user_id = :'alice';
select tests.login_as(:'alice');
select throws_ok(format($$select public.save_cook('%s', null, '{}')$$, private.uuid_v7()), '42501', 'forbidden', '帳號停用不能寫');
select tests.logout();

select * from finish();
rollback;
