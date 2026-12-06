-- 祖先縮圖的副本：公開讀取，App 不能寫（只有 link 函式用 service_role 寫）
begin;
select plan(6);

select tests.create_user('someone@zhusha.test') as someone \gset

select is((select public from storage.buckets where id = 'link-thumbnails'), true, 'bucket 公開讀取');
select is((select file_size_limit from storage.buckets where id = 'link-thumbnails'), 512000::bigint, '一張最多 500 KB');

select tests.login_as(:'someone');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('link-thumbnails', 'abc.jpg')$$,
  '42501', null, '登入的人不能上傳');
select tests.logout();

set local role anon;
select throws_ok($$insert into storage.objects (bucket_id, name) values ('link-thumbnails', 'abc.jpg')$$,
  '42501', null, '匿名不能上傳');
reset role;

-- 已經有的檔案，App 改不了（RLS 沒有給 update，所以一列都不會被改到）
insert into storage.objects (bucket_id, name) values ('link-thumbnails', 'kept.jpg');
select tests.login_as(:'someone');
select is_empty($$update storage.objects set name = 'moved.jpg' where bucket_id = 'link-thumbnails' returning 1$$, '登入的人改不了');
select tests.logout();
select is((select count(*)::int from storage.objects where bucket_id = 'link-thumbnails' and name = 'kept.jpg'), 1, '檔案還在、沒被改名');

select * from finish();
rollback;
