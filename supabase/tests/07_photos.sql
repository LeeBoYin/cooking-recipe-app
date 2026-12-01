-- 照片：Storage 依路徑的存取、photos 表只能經資料庫函式寫（16 第四節）
begin;
select plan(13);

select tests.create_user('owner@zhusha.test') as owner \gset
select tests.create_user('stranger@zhusha.test') as stranger \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset

---------------------------------------------------------------------------
-- users/{userId}/：本人才能讀寫
---------------------------------------------------------------------------
select tests.login_as(:'owner');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%s/%s.webp')$$, :'owner', :'p1'),
  '可以上傳到自己的路徑');
select lives_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%1$s/%2$s_feed.webp'), ('photos', 'users/%1$s/%2$s_thumb.webp')$$, :'owner', :'p1'),
  '另外兩個尺寸');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%s/%s.webp')$$, :'stranger', :'p2'),
  '42501', null, '不能上傳到別人的路徑');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'kitchens/%s/%s.webp')$$, :'owner', :'p2'),
  '42501', null, '只開放 users/ 開頭的路徑');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('photos', 'users/not-a-uuid/x.webp')$$,
  '42501', null, '路徑格式不對一律拒絕');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%s/%s.jpg')$$, :'owner', :'p2'),
  '42501', null, '不是 .webp 的檔名拒絕');
select is((select count(*)::int from storage.objects where bucket_id = 'photos'), 3, '本人讀得到');
select tests.logout();

select tests.login_as(:'stranger');
select is((select count(*)::int from storage.objects where bucket_id = 'photos'), 0, '別人讀不到');
select tests.logout();

set local role anon;
select is((select count(*)::int from storage.objects where bucket_id = 'photos'), 0, '匿名讀不到');
reset role;

---------------------------------------------------------------------------
-- photos 表：App 不能直接寫
---------------------------------------------------------------------------
select tests.login_as(:'owner');
select throws_ok(format(
  $$insert into public.photos (id, user_id, owner_type, owner_id, storage_path, feed_path, thumb_path, width, height)
    values ('%1$s', '%2$s', 'avatar', '%2$s', 'users/%2$s/avatar/%1$s.webp', 'users/%2$s/avatar/%1$s.webp', 'users/%2$s/avatar/%1$s.webp', 400, 400)$$,
  :'p2', :'owner'), '42501', null, '不能直接新增');
select throws_ok($$update public.photos set sort_order = 1$$, '42501', null, '不能直接修改');
select throws_ok($$delete from public.photos$$, '42501', null, '不能直接刪除');
select tests.logout();

---------------------------------------------------------------------------
-- 停用帳號不能上傳
---------------------------------------------------------------------------
update public.user_profiles set status = 'suspended' where user_id = :'owner';
select tests.login_as(:'owner');
select throws_ok(format($$insert into storage.objects (bucket_id, name) values ('photos', 'users/%s/%s.webp')$$, :'owner', :'p2'),
  '42501', null, '停用的帳號不能上傳');
select tests.logout();

select * from finish();
rollback;
