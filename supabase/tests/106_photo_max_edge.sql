-- 2-114 草稿的照片存 3200px：已發佈的紀錄長邊不能超過 1600px（publish_cook、update_cook 擋下，回 photo_edits_pending）
begin;
select plan(19);

select tests.create_user('alice@zhusha.test') as alice \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as c_new \gset
select private.uuid_v7() as c_noratio \gset
select private.uuid_v7() as c_oldd \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as p_big \gset
select private.uuid_v7() as p_big_out \gset
select private.uuid_v7() as p_edge \gset
select private.uuid_v7() as p_old \gset
select private.uuid_v7() as p_nr \gset
select private.uuid_v7() as p_pub \gset
select private.uuid_v7() as p_add_big \gset
select private.uuid_v7() as p_add_ok \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values
  (:'alice', :'p_big'), (:'alice', :'p_big_out'), (:'alice', :'p_edge'), (:'alice', :'p_old'), (:'alice', :'p_nr'),
  (:'alice', :'p_pub'), (:'alice', :'p_add_big'), (:'alice', :'p_add_ok')
) t (u, p), (values (''), ('_feed'), ('_thumb')) x (s);

insert into public.versions (id, user_id) values (:'va', :'alice');
insert into public.cooks (id, user_id, title, cooked_on, version_id, photo_ratio) values
  (:'c_new', :'alice', '新草稿', '2026-12-01', :'va', 'wide'),
  (:'c_noratio', :'alice', '沒比例的草稿', '2026-12-01', :'va', null),
  (:'c_oldd', :'alice', '舊草稿', '2026-12-01', :'va', 'wide');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, photo_ratio) values
  (:'c_pub', :'alice', :'va', '已發佈的', '2026-11-20', 'published', '2026-11-20 12:00+00', 'wide');
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p_old', :'alice', 'cook', :'c_oldd', 0, format('users/%s/%s.webp', :'alice', :'p_old'), format('users/%s/%s_feed.webp', :'alice', :'p_old'), format('users/%s/%s_thumb.webp', :'alice', :'p_old'), 1600, 1200),
  (:'p_pub', :'alice', 'cook', :'c_pub', 0, format('users/%s/%s.webp', :'alice', :'p_pub'), format('users/%s/%s_feed.webp', :'alice', :'p_pub'), format('users/%s/%s_thumb.webp', :'alice', :'p_pub'), 1600, 1200);

select tests.login_as(:'alice');

-- 草稿存得進 3200px（save_cook 不擋）
select lives_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 3200, "height": 2400}]')$$,
  :'c_new', (select updated_at from public.cooks where id = :'c_new'), :'p_big'), 'save_cook：草稿存 3200x2400');
select is((select width from public.photos where id = :'p_big'), 3200, '草稿照片的尺寸存進去了');

-- 舊版 App（不帶 p_photos）發佈新草稿：比例符合、沒編輯，但長邊 3200px，擋下
select throws_ok(format($$select public.publish_cook(p_id => '%s')$$, :'c_new'),
  '23514', 'photo_edits_pending', '舊版發佈新草稿（3200px）：擋下，回舊版也看得懂的 photo_edits_pending');
select is((select status from public.cooks where id = :'c_new'), 'draft', '擋下之後還是草稿');
select is((select count(*)::int from public.photos where id = :'p_big'), 1, '草稿的照片原封不動');

-- 沒選過比例的草稿也一樣擋（長邊的檢查不看比例）
select lives_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 3200, "height": 3200}]')$$,
  :'c_noratio', (select updated_at from public.cooks where id = :'c_noratio'), :'p_nr'), 'save_cook：沒比例的草稿存 3200x3200');
select throws_ok(format($$select public.publish_cook('%s')$$, :'c_noratio'), '23514', 'photo_edits_pending', '沒比例、長邊 3200px：擋下');

-- 帶 p_photos 換成輸出好的 1600px：同一個交易發佈
select throws_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 1601, "height": 1200}]')$$, :'c_new', :'p_edge'),
  '23514', 'photo_edits_pending', 'p_photos 帶 1601px：擋下');
select is((select array_agg(id) from public.photos where owner_id = :'c_new'), array[:'p_big']::uuid[], '復原：還是原本的 3200px 照片');
select lives_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 1600, "height": 1200}]')$$, :'c_new', :'p_big_out'),
  'p_photos 帶輸出好的 1600x1200：發佈成功');
select is((select status from public.cooks where id = :'c_new'), 'published', '已發佈');
select is((select max(greatest(width, height)) from public.photos where owner_id = :'c_new'), 1600, '已發佈紀錄的照片長邊是 1600px');

-- 舊草稿（1600px、比例符合）照常發佈
select lives_ok(format($$select public.publish_cook('%s')$$, :'c_oldd'), '舊草稿的 1600px 照片：照常發佈');
select is((select status from public.cooks where id = :'c_oldd'), 'published', '舊草稿已發佈');

-- update_cook：編輯已發佈的紀錄時加新照片
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[
  {"id": "%s", "width": 1600, "height": 1200}, {"id": "%s", "width": 3200, "height": 2400}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_pub', :'p_add_big'),
  '23514', 'photo_edits_pending', '加一張沒輸出的 3200px 新照片：擋下');
select is((select count(*)::int from public.photos where id = :'p_add_big'), 0, '擋下的照片沒留下');
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[
  {"id": "%s", "width": 1600, "height": 1200}, {"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_pub', :'p_add_ok'), '加一張輸出好的 1600px 新照片：成功');
select is((select count(*)::int from public.photos where owner_id = :'c_pub'), 2, '兩張照片');
-- 沒帶照片、也沒改比例：不檢查照片，文字照常能補寫
select lives_ok(format($$select public.update_cook('%s', '%s', '{"body": "補一句"}')$$, :'c_pub', (select updated_at from public.cooks where id = :'c_pub')),
  '只改文字：照常');

select * from finish();
rollback;
