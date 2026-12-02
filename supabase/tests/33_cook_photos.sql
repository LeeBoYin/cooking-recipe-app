-- 紀錄的照片：跟著紀錄的可見範圍、張數上限、路徑格式、Storage 讀寫（16 第四節）
begin;
select plan(25);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
select private.uuid_v7() as p_bob \gset
select private.uuid_v7() as p_missing \gset

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'ca', :'alice', :'va', '阿麗的菜', '2026-11-20', 'published', now()),
  (:'cb', :'bob', :'vb', '鮑伯的菜', '2026-11-20', 'published', now());

-- 三個尺寸的檔案都先上傳（以資料庫擁有者身分，模擬手機已經傳完）
insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'alice', :'p1'), (:'alice', :'p2'), (:'alice', :'p3'), (:'alice', :'p4'), (:'bob', :'p_bob')) t (u, p),
  (values (''), ('_feed'), ('_thumb')) x (s);

insert into storage.objects (bucket_id, name) values ('photos', format('users/%s/avatar/%s.webp', :'alice', :'p3'));

create function tests.cook_photo(p_id uuid, p_user uuid, p_cook uuid, p_order int)
returns text
language sql
as $$
  select format($f$insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
    values ('%1$s', '%2$s', 'cook', '%3$s', %4$s, 'users/%2$s/%1$s.webp', 'users/%2$s/%1$s_feed.webp', 'users/%2$s/%1$s_thumb.webp', 1600, 1200)$f$,
    p_id, p_user, p_cook, p_order);
$$;

---------------------------------------------------------------------------
-- 建立：檔案要已經在 Storage、擁有者要存在而且是自己的紀錄
---------------------------------------------------------------------------
select lives_ok(tests.cook_photo(:'p1', :'alice', :'ca', 0), '三個檔案都在就可以建立');
select lives_ok(tests.cook_photo(:'p2', :'alice', :'ca', 1), '第二張');
select lives_ok(tests.cook_photo(:'p_bob', :'bob', :'cb', 0), '別人的紀錄照片');
select throws_ok(tests.cook_photo(:'p_missing', :'alice', :'ca', 2), '23503', null, '檔案還沒上傳不能建立');
select throws_ok(tests.cook_photo(private.uuid_v7(), :'alice', private.uuid_v7(), 2), '23503', null, '紀錄不存在');
select throws_ok(tests.cook_photo(:'p3', :'alice', :'cb', 0), '23503', null, '不能掛在別人的紀錄上');
select throws_ok(format($$insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
  values ('%1$s', '%2$s', 'cook', '%3$s', 2, 'users/%2$s/%1$s.webp', 'users/%2$s/%1$s.webp', 'users/%2$s/%1$s_thumb.webp', 1600, 1200)$$, :'p3', :'alice', :'ca'),
  '23514', null, '大圖與中圖的路徑要對得上');
select throws_ok(format($$insert into public.photos (id, user_id, owner_type, owner_id, sort_order, caption, storage_path, feed_path, thumb_path, width, height)
  values ('%1$s', '%2$s', 'cook', '%3$s', 2, %4$L, 'users/%2$s/%1$s.webp', 'users/%2$s/%1$s_feed.webp', 'users/%2$s/%1$s_thumb.webp', 1600, 1200)$$, :'p3', :'alice', :'ca', repeat('標', 21)),
  '22001', null, '標註超過 20 字');
select throws_ok(format($$insert into public.photos (id, user_id, owner_type, owner_id, sort_order, caption, storage_path, feed_path, thumb_path, width, height)
  values ('%1$s', '%2$s', 'avatar', '%2$s', 0, '大頭貼', 'users/%2$s/avatar/%1$s.webp', 'users/%2$s/avatar/%1$s.webp', 'users/%2$s/avatar/%1$s.webp', 400, 400)$$, :'p3', :'alice'),
  '23514', null, '只有紀錄的照片有標註');
select throws_ok(format($$insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
  values ('%1$s', '%2$s', 'recipe', '%3$s', 2, 'users/%2$s/%1$s.webp', 'users/%2$s/%1$s_feed.webp', 'users/%2$s/%1$s_thumb.webp', 1600, 1200)$$, :'p3', :'alice', :'ca'),
  '23514', null, '擁有者只有 cook 與 avatar');

---------------------------------------------------------------------------
-- 順序不重複（換順序時到交易結束才檢查）、張數上限
---------------------------------------------------------------------------
select lives_ok($$update public.photos set sort_order = 1 - sort_order where owner_type = 'cook' and sort_order in (0, 1) and user_id = (select user_id from public.photos where sort_order = 1 and owner_type = 'cook' limit 1)$$,
  '一次調換兩張的順序');
set constraints public.photos_order_unique immediate;
select throws_ok(tests.cook_photo(:'p3', :'alice', :'ca', 1), '23505', null, '同一筆紀錄的順序不能重複');
set constraints public.photos_order_unique deferred;

update public.app_config set max_photos_per_cook = 3;
select lives_ok(tests.cook_photo(:'p3', :'alice', :'ca', 2), '第三張（上限 3）');
select throws_ok(tests.cook_photo(:'p4', :'alice', :'ca', 3), '23514', null, '超過張數上限');
update public.app_config set max_photos_per_cook = 10;

select throws_ok(format($$update public.photos set owner_id = '%s' where id = '%s'$$, :'cb', :'p1'), '23514', null, '照片不能換紀錄');
select lives_ok(format($$update public.photos set caption = '完成' where id = '%s'$$, :'p1'), '可以改標註');

---------------------------------------------------------------------------
-- 讀：跟著紀錄；App 不能直接寫
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.photos where owner_type = 'cook'), 3, '作者看得到自己紀錄的照片');
select throws_ok(tests.cook_photo(:'p4', :'alice', :'ca', 3), '42501', null, '不能直接新增紀錄的照片');
select throws_ok($$delete from public.photos where owner_type = 'cook'$$, '42501', null, '不能直接刪除');
select is((select count(*)::int from storage.objects where bucket_id = 'photos' and name like format('users/%s/%%', :'alice')), 13, '作者讀得到自己的檔案');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from public.photos where owner_id = :'ca'), 0, '別人看不到紀錄的照片資料列');
select is((select count(*)::int from storage.objects where bucket_id = 'photos' and name like format('users/%s/%%', :'alice')), 0, '別人讀不到紀錄的照片檔（階段一沒有好友）');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%s/%s.webp')$$, :'alice', private.uuid_v7()),
  '42501', null, '不能上傳到別人的路徑');
select tests.logout();

---------------------------------------------------------------------------
-- 紀錄真正刪除時，照片資料列一起刪
---------------------------------------------------------------------------
delete from public.cooks where id = :'ca';
select is((select count(*)::int from public.photos where owner_id = :'ca'), 0, '紀錄刪除後照片資料列也沒了');
select is((select count(*)::int from public.photos where owner_id = :'cb'), 1, '別人的照片不受影響');

select * from finish();
rollback;
