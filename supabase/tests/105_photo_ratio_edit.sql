-- 2-108 照片比例與編輯的資料：cooks.photo_ratio、photos.edit、publish_cook 的 p_photos 與 photo_edits_pending、update_cook 的比例檢查
begin;
select plan(56);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_old \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as c_new \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p1b \gset
select private.uuid_v7() as p2b \gset
select private.uuid_v7() as p_old \gset
select private.uuid_v7() as p_pub \gset
select private.uuid_v7() as p_pub2 \gset
select private.uuid_v7() as p_bob \gset
select private.uuid_v7() as p_new \gset
select private.uuid_v7() as p_w1 \gset
select private.uuid_v7() as p_w2 \gset
select private.uuid_v7() as p_w3 \gset

-- 模擬手機已經把三個尺寸傳完
insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values
  (:'alice', :'p1'), (:'alice', :'p2'), (:'alice', :'p1b'), (:'alice', :'p2b'), (:'alice', :'p_old'),
  (:'alice', :'p_pub'), (:'alice', :'p_pub2'), (:'alice', :'p_new'), (:'alice', :'p_w1'), (:'alice', :'p_w2'), (:'alice', :'p_w3'), (:'bob', :'p_bob')
) t (u, p), (values (''), ('_feed'), ('_thumb')) x (s);

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, title, cooked_on, version_id) values
  (:'c_draft', :'alice', '紅燒肉', '2026-12-01', :'va'),
  (:'c_old', :'alice', '舊版開的草稿', '2026-12-01', :'va');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'c_pub', :'alice', :'va', '已發佈的', '2026-11-20', 'published', '2026-11-20 12:00+00'),
  (:'c_bob', :'bob', :'vb', '鮑伯的', '2026-11-20', 'published', now());
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p_old', :'alice', 'cook', :'c_old', 0, format('users/%s/%s.webp', :'alice', :'p_old'), format('users/%s/%s_feed.webp', :'alice', :'p_old'), format('users/%s/%s_thumb.webp', :'alice', :'p_old'), 1600, 1200),
  (:'p_pub', :'alice', 'cook', :'c_pub', 0, format('users/%s/%s.webp', :'alice', :'p_pub'), format('users/%s/%s_feed.webp', :'alice', :'p_pub'), format('users/%s/%s_thumb.webp', :'alice', :'p_pub'), 1600, 1200),
  (:'p_bob', :'bob', 'cook', :'c_bob', 0, format('users/%s/%s.webp', :'bob', :'p_bob'), format('users/%s/%s_feed.webp', :'bob', :'p_bob'), format('users/%s/%s_thumb.webp', :'bob', :'p_bob'), 1600, 1200);

select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- save_cook：存得進比例與 edit
---------------------------------------------------------------------------
select lives_ok(format($$select public.save_cook('%s', null, '{"photo_ratio": "tall"}', null, '[
  {"id": "%s", "width": 3000, "height": 4000,
   "edit": {"schemaVersion": 1, "filter": "warm", "strength": 60, "crop": {"cx": 0.5, "cy": 0.4, "zoom": 1.5}}},
  {"id": "%s", "width": 1200, "height": 1600,
   "edit": {"schemaVersion": 1, "filter": "original", "strength": 0}}]')$$,
  :'c_draft', :'p1', :'p2'), 'save_cook：存比例與兩張照片的編輯');
select is((select photo_ratio from public.cooks where id = :'c_draft'), 'tall', '比例存進 cooks.photo_ratio');
select is((select edit ->> 'filter' from public.photos where id = :'p1'), 'warm', '照片的 edit 存進去了');
select is((select (edit -> 'crop' ->> 'zoom')::numeric from public.photos where id = :'p1'), 1.5, '裁切的參數也在');
select is((select edit ->> 'strength' from public.photos where id = :'p2'), '0', '選原圖時強度也留著');

-- 草稿讀得到
select is((select count(*)::int from public.photos where owner_id = :'c_draft' and edit is not null), 2, '作者讀得到草稿照片的 edit');

-- 沒帶 edit 的鍵（舊版 App 重存清單）：不動；帶 null：清掉
select lives_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[
  {"id": "%s", "width": 3000, "height": 4000},
  {"id": "%s", "width": 1200, "height": 1600, "edit": null}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1', :'p2'), '重存清單：一張沒帶 edit、一張帶 null');
select is((select edit ->> 'filter' from public.photos where id = :'p1'), 'warm', '沒帶 edit 的鍵：舊的編輯不被蓋掉');
select is((select edit from public.photos where id = :'p2'), null, 'edit 帶 null：清掉');

-- 格式檢查
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 1, "filter": "sepia", "strength": 50}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', 'filter 不在清單內');
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 101}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', 'strength 超過 100');
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 2, "filter": "warm", "strength": 50}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', 'schemaVersion 不是 1');
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 50, "crop": {"cx": 1.2, "cy": 0.5, "zoom": 1}}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', 'crop 的中心超出 0–1');
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 50, "crop": {"cx": 0.5, "cy": 0.5, "zoom": 2.5}}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', 'zoom 超過 2');
select throws_ok(format($$select public.save_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 100, "height": 100, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 50, "extra": 1}}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'),
  '22023', 'invalid_argument: photos', '多餘的欄位不收');
select throws_ok(format($$select public.save_cook('%s', '%s', '{"photo_ratio": "panorama"}')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft')),
  '22023', 'invalid_argument: fields', '比例不在 tall／square／wide 內');

-- 資料表的檢查是最後一道：就算有函式漏了也寫不進壞資料（用管理身分直接改，繞過函式）
select tests.logout();
select throws_ok(format($$update public.photos set edit = '{"schemaVersion": 1, "filter": "bad", "strength": 5}' where id = '%s'$$, :'p1'),
  '23514', null, '資料表的 CHECK 擋下不合格式的 edit');
select throws_ok(format($$update public.cooks set photo_ratio = 'wide2' where id = '%s'$$, :'c_draft'),
  '23514', null, '資料表的 CHECK 擋下不合規定的比例');

select tests.login_as(:'alice');
-- service_role 直接寫 edit：CHECK 會用寫入者的權限呼叫格式函式，要有執行權
set role service_role;
select lives_ok(format($$update public.photos set edit = '{"schemaVersion": 1, "filter": "rich", "strength": 80}' where id = '%s'$$, :'p2'),
  'service_role 直接寫合格的 edit：成功');
select is((select edit ->> 'filter' from public.photos where id = :'p2'), 'rich', 'service_role 真的更新到那一列');
select throws_ok(format($$update public.photos set edit = '{"schemaVersion": 1, "filter": "bad", "strength": 5}' where id = '%s'$$, :'p2'),
  '23514', null, 'service_role 寫不合格的 edit：被 CHECK 擋下（不是 permission denied）');
reset role;

-- 比例可以清掉
select lives_ok(format($$select public.save_cook('%s', '%s', '{"photo_ratio": null}')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft')), '比例帶 null 是清掉');
select is((select photo_ratio from public.cooks where id = :'c_draft'), null, '比例清掉了');

---------------------------------------------------------------------------
-- publish_cook：還有沒套用的照片就擋下來
---------------------------------------------------------------------------
-- p1 還有 edit：不能發佈
select throws_ok(format($$select public.publish_cook('%s')$$, :'c_draft'), '23514', 'photo_edits_pending', '照片還有 edit：不發佈');
select is((select status from public.cooks where id = :'c_draft'), 'draft', '擋下之後還是草稿');

-- 草稿有比例，照片的比例不符（edit 已經沒有）：不發佈
select lives_ok(format($$select public.save_cook('%s', '%s', '{"photo_ratio": "square"}', null, '[{"id": "%s", "width": 1600, "height": 1200, "edit": null}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'p1'), '草稿：選方形、照片還是 4:3');
select throws_ok(format($$select public.publish_cook('%s')$$, :'c_draft'), '23514', 'photo_edits_pending', '照片比例不符：不發佈');

-- 換成裁好的新照片、同一個交易發佈（帶 p_photos 不能帶 edit）
select throws_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 1080, "height": 1080, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 50}}]')$$,
  :'c_draft', :'p1b'), '22023', 'invalid_argument: photos', 'publish_cook 的照片清單不能帶 edit');
select throws_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 1600, "height": 1200}]')$$, :'c_draft', :'p1b'),
  '23514', 'photo_edits_pending', '換進來的照片比例還是不符：整個復原');
select is((select array_agg(id) from public.photos where owner_type = 'cook' and owner_id = :'c_draft'), array[:'p1']::uuid[], '復原：還是原來那張照片');
select is((select edit from public.photos where id = :'p1'), null, '（原照片沒被動）');

select lives_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 1080, "height": 1080, "caption": "完成"}]')$$, :'c_draft', :'p1b'),
  '換成裁好的方形照片、同時發佈');
select is((select status from public.cooks where id = :'c_draft'), 'published', '已發佈');
select is((select array_agg(id) from public.photos where owner_type = 'cook' and owner_id = :'c_draft'), array[:'p1b']::uuid[], '原本的照片列刪了，換成新的');
select is((select caption from public.photos where id = :'p1b'), '完成', '標註跟著新照片');

---------------------------------------------------------------------------
-- 舊版 App：不帶新參數、沒選過比例
---------------------------------------------------------------------------
select lives_ok(format($$select public.publish_cook(p_id => '%s')$$, :'c_old'), '舊版呼叫方式（只帶 p_id）：沒比例的草稿照常發佈');
select is((select status from public.cooks where id = :'c_old'), 'published', '舊版自己開的草稿發佈成功');
select lives_ok(format($$select public.save_cook(p_id => '%s', p_fields => '{"title": "舊版新草稿"}', p_version => '{"id": "%s"}', p_photos => '[{"id": "%s", "width": 1600, "height": 1200}]')$$, :'c_new', :'va', :'p_new'),
  '舊版 save_cook（不帶新鍵）照常能存');
select lives_ok(format($$select public.publish_cook(p_id => '%s', p_expected_updated_at => '%s')$$, :'c_new', (select updated_at from public.cooks where id = :'c_new')),
  '舊版帶 p_expected_updated_at 發佈：照常成功');
select is((select count(*)::int from pg_proc where proname = 'publish_cook' and pronamespace = 'public'::regnamespace), 1, 'publish_cook 只有一個版本，PostgREST 不會分不清');

---------------------------------------------------------------------------
-- update_cook：比例檢查
---------------------------------------------------------------------------
select lives_ok(format($$select public.update_cook('%s', '%s', '{"body": "改一下文字"}')$$, :'c_pub', (select updated_at from public.cooks where id = :'c_pub')),
  '沒選過比例的舊紀錄：照常補寫');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"photo_ratio": "tall"}')$$, :'c_pub', (select updated_at from public.cooks where id = :'c_pub')),
  '23514', 'photo_edits_pending', '改成直的、照片還是 4:3：擋下');
select is((select photo_ratio from public.cooks where id = :'c_pub'), null, '擋下之後比例沒存');
select lives_ok(format($$select public.update_cook('%s', '%s', '{"photo_ratio": "tall"}', null, '[{"id": "%s", "width": 1080, "height": 1350}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_pub2'), '同時換成 4:5 的照片：成功');
select is((select photo_ratio from public.cooks where id = :'c_pub'), 'tall', '比例存好了');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_pub'),
  '23514', 'photo_edits_pending', '有比例時換進不符的照片：擋下');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1080, "height": 1350, "edit": {"schemaVersion": 1, "filter": "warm", "strength": 50}}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_pub2'),
  '22023', 'invalid_argument: photos', 'update_cook 的照片不能帶 edit');
-- 比例的誤差：用新的照片 ID（已存在的照片不會被更新尺寸）
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1079, "height": 1350}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_w1'), '直的 1079x1350（誤差在 2% 內）：符合');
select is((select width from public.photos where id = :'p_w1'), 1079, '尺寸真的存進去了');
select throws_ok(format($$select public.update_cook('%s', '%s', '{}', null, '[{"id": "%s", "width": 1080, "height": 1300}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_w2'),
  '23514', 'photo_edits_pending', '直的 1080x1300（比 4:5 寬了約 3.8%）：擋下');
select is((select count(*)::int from public.photos where id = :'p_w2'), 0, '擋下的照片沒留下');
select lives_ok(format($$select public.update_cook('%s', '%s', '{"photo_ratio": "wide"}', null, '[{"id": "%s", "width": 1600, "height": 1200}]')$$,
  :'c_pub', (select updated_at from public.cooks where id = :'c_pub'), :'p_w3'), '改成橫的、換成 1600x1200（4:3）：符合');
select is((select photo_ratio from public.cooks where id = :'c_pub'), 'wide', '比例改成 wide');

---------------------------------------------------------------------------
-- 不是自己的紀錄
---------------------------------------------------------------------------
select throws_ok(format($$select public.update_cook('%s', now(), '{"photo_ratio": "square"}')$$, :'c_bob'),
  'P0002', 'cook_not_found', '別人的紀錄不能改比例');
select throws_ok(format($$select public.save_cook('%s', null, '{"photo_ratio": "square"}')$$, :'c_bob'),
  'P0002', 'cook_not_found', '別人的紀錄不能用 save_cook 改');
select throws_ok(format($$select public.publish_cook('%s', null, '[{"id": "%s", "width": 100, "height": 100}]')$$, :'c_bob', :'p_new'),
  'P0002', 'cook_not_found', '別人的紀錄不能用 publish_cook 換照片');

select * from finish();
rollback;
