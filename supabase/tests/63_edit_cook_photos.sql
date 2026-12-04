-- 2-23 update_cook 的 p_photos：發佈後的照片改動和文字在同一個交易裡存好
begin;
select plan(27);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p_new \gset
select private.uuid_v7() as p_bob \gset
select private.uuid_v7() as p_missing \gset

-- 模擬手機已經把三個尺寸傳完
insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'alice', :'p1'), (:'alice', :'p2'), (:'alice', :'p3'), (:'alice', :'p_new'), (:'bob', :'p_bob')) t (u, p),
  (values (''), ('_feed'), ('_thumb')) x (s);

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c1', :'alice', :'va', '紅燒肉', '2026-11-20', 'published', '2026-11-20 12:00+00'),
  (:'c_bob', :'bob', :'vb', '鮑伯的', '2026-11-20', 'published', now());
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_draft', :'alice', '草稿', '2026-11-27');
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p1', :'alice', 'cook', :'c1', 0, format('users/%s/%s.webp', :'alice', :'p1'), format('users/%s/%s_feed.webp', :'alice', :'p1'), format('users/%s/%s_thumb.webp', :'alice', :'p1'), 1600, 1200),
  (:'p2', :'alice', 'cook', :'c1', 1, format('users/%s/%s.webp', :'alice', :'p2'), format('users/%s/%s_feed.webp', :'alice', :'p2'), format('users/%s/%s_thumb.webp', :'alice', :'p2'), 1600, 1200),
  (:'p_bob', :'bob', 'cook', :'c_bob', 0, format('users/%s/%s.webp', :'bob', :'p_bob'), format('users/%s/%s_feed.webp', :'bob', :'p_bob'), format('users/%s/%s_thumb.webp', :'bob', :'p_bob'), 1600, 1200);

select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- 加、拿掉、排序，連同文字一起存好
---------------------------------------------------------------------------
select lives_ok(format($$select public.update_cook('%s', '%s', '{"body": "先炒糖色"}', null, '[
  {"id": "%s", "width": 1600, "height": 1200},
  {"id": "%s", "width": 1200, "height": 1600},
  {"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p_new', :'p1', :'p2'), '新增一張、換順序，同時改文字');
select is((select array_agg(id order by sort_order) from public.photos where owner_type = 'cook' and owner_id = :'c1'),
  array[:'p_new', :'p1', :'p2']::uuid[], '順序依清單，第一張是代表照');
select is((select body from public.cooks where id = :'c1'), '先炒糖色', '文字也一起存好');
select is((select feed_path from public.photos where id = :'p_new'), format('users/%s/%s_feed.webp', :'alice', :'p_new'), '路徑由 ID 算出來');
select is((select published_at from public.cooks where id = :'c1'), '2026-11-20 12:00+00'::timestamptz, '不改 published_at，動態上的位置不變');

select lives_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[
  {"id": "%s", "width": 1200, "height": 1600},
  {"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p1', :'p2'), '只改照片：拿掉一張');
select is((select array_agg(id order by sort_order) from public.photos where owner_type = 'cook' and owner_id = :'c1'),
  array[:'p1', :'p2']::uuid[], '拿掉的照片列刪除了');
select is((select count(*)::int from storage.objects where bucket_id = 'photos' and name like '%' || :'p_new' || '%'), 3,
  '檔案不在這裡刪，留給孤兒照片檔掃描');
select is((select published_at from public.cooks where id = :'c1'), '2026-11-20 12:00+00'::timestamptz, '只改照片也不動 published_at');
select is((select edited_at from public.cooks where id = :'c1') is null, false, '前面改過文字：edited_at 有值（只改照片不會再更新它）');

-- 沒帶 p_photos（舊版 App）：照片不動
select lives_ok(format($$select public.update_cook('%s', '%s', '{"title": "東坡肉"}')$$, :'c1', (select updated_at from public.cooks where id = :'c1')),
  '舊版只送文字：照樣能存');
select is((select count(*)::int from public.photos where owner_type = 'cook' and owner_id = :'c1'), 2, '照片沒被動');
select lives_ok(format($$select public.update_cook('%s', '%s', '{"title": "東坡肉"}', null, null)$$, :'c1', (select updated_at from public.cooks where id = :'c1')),
  'p_photos 是 null：不動');
select is((select count(*)::int from public.photos where owner_type = 'cook' and owner_id = :'c1'), 2, '照片還是兩張');

---------------------------------------------------------------------------
-- 擋下來的情況（失敗要整個復原）
---------------------------------------------------------------------------
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": "不該存"}', null, '[]')$$, :'c1', (select updated_at from public.cooks where id = :'c1')),
  '23514', 'cook_incomplete', '發佈後不能一張都沒有');
select is((select title from public.cooks where id = :'c1'), '東坡肉', '失敗的呼叫連文字都沒存');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, (select jsonb_agg(jsonb_build_object('id', private.uuid_v7(), 'width', 100, 'height', 100)) from generate_series(1, 11)))$$,
  :'c1', (select updated_at from public.cooks where id = :'c1')), '23514', 'photo_limit_reached', '超過 10 張');
select is((select count(*)::int from public.photos where owner_type = 'cook' and owner_id = :'c1'), 2, '超過上限：照片沒被動');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p_bob'), '23505', 'photo_id_taken', '別人的照片 ID 不能拿來建');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p_missing'), '23503', null, '檔案還沒傳完不能建立');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}, {"id": "%s", "width": 100, "height": 100}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p1', :'p1'), '22023', null, '照片 ID 重複');

-- 並發：兩個畫面拿同一個 updated_at，後存的被擋，照片也不會被蓋掉
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1200, "height": 1600}]')$$,
  :'c1', (select updated_at from public.cooks where id = :'c1'), :'p1'), '先存的：只留一張');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1200, "height": 1600}, {"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c1', (select updated_at - interval '1 second' from public.cooks where id = :'c1'), :'p1', :'p2'), 'P0001', 'cook_conflict', '後存的 updated_at 不一致：被擋');
select is((select count(*)::int from public.photos where owner_type = 'cook' and owner_id = :'c1'), 1, '被擋的那次沒有動到照片');

---------------------------------------------------------------------------
-- 別人不能改、草稿不能走這裡
---------------------------------------------------------------------------
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$,
  :'c_bob', now(), :'p1'), 'P0002', 'cook_not_found', '不是自己的紀錄不能改照片');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'), '23514', 'cook_not_editable', '草稿走 save_cook');
select tests.logout();

select tests.login_as(:'bob');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100}]')$$,
  :'c1', now(), :'p_bob'), 'P0002', 'cook_not_found', '朋友不能改作者的照片');
select tests.logout();

select * from finish();
rollback;
