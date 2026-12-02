-- 每日維護：到期的紀錄與想做（05〈刪除〉）：沒有人參考就整筆刪除，有人參考就留墓碑
begin;
select plan(23);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as v_gone \gset
select private.uuid_v7() as v_keep \gset
select private.uuid_v7() as v_ref \gset
select private.uuid_v7() as c_gone \gset
select private.uuid_v7() as c_keep_old \gset
select private.uuid_v7() as c_keep_live \gset
select private.uuid_v7() as c_recent \gset
select private.uuid_v7() as c_ref \gset
select private.uuid_v7() as c_ref_expired \gset
select private.uuid_v7() as c_ref_live \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as p_gone \gset
select private.uuid_v7() as p_ref \gset
select private.uuid_v7() as a1 \gset
select private.uuid_v7() as w_ref \gset
select private.uuid_v7() as w_expired \gset
select private.uuid_v7() as w_recent \gset
select private.uuid_v7() as w_live \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p_gone'), (:'p_ref')) t (p), (values (''), ('_feed'), ('_thumb')) x (s);
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'a1', 'web:example.com/a', 'https://example.com/a', 'article', 'example.com', 'ok');

-- v_gone：只有一筆紀錄、已到期；v_keep：一筆到期、一筆還在；v_ref：到期的紀錄有人參考
insert into public.versions (id, user_id) values (:'v_gone', :'alice'), (:'v_keep', :'alice'), (:'v_ref', :'alice');
insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at, deleted_at) values
  (:'c_gone', :'alice', :'v_gone', '到期沒人參考', '內容', '2026-01-01', 'published', now() - interval '60 days', now() - interval '31 days'),
  (:'c_keep_old', :'alice', :'v_keep', '到期的', null, '2026-01-02', 'published', now() - interval '60 days', now() - interval '31 days'),
  (:'c_keep_live', :'alice', :'v_keep', '還在的', null, '2026-02-01', 'published', now() - interval '50 days', null),
  (:'c_recent', :'alice', :'v_keep', '剛刪掉的', null, '2026-02-02', 'published', now() - interval '50 days', now() - interval '3 days'),
  (:'c_ref', :'alice', :'v_ref', '有人參考的', '做法', '2026-01-03', 'published', now() - interval '60 days', now() - interval '31 days'),
  (:'c_ref_expired', :'alice', :'v_ref', '參考的想做已到期', null, '2026-01-04', 'published', now() - interval '60 days', now() - interval '31 days'),
  (:'c_ref_live', :'alice', :'v_ref', '還在的', null, '2026-01-05', 'published', now() - interval '60 days', null);
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_draft', :'alice', '草稿', '2026-01-01');
update public.versions set starred_cook_id = :'c_ref' where id = :'v_ref';
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p_gone', :'alice', 'cook', :'c_gone', 0, format('users/%s/%s.webp', :'alice', :'p_gone'), format('users/%s/%s_feed.webp', :'alice', :'p_gone'), format('users/%s/%s_thumb.webp', :'alice', :'p_gone'), 100, 100),
  (:'p_ref', :'alice', 'cook', :'c_ref', 0, format('users/%s/%s.webp', :'alice', :'p_ref'), format('users/%s/%s_feed.webp', :'alice', :'p_ref'), format('users/%s/%s_thumb.webp', :'alice', :'p_ref'), 100, 100);
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_ref', 'ancestor', :'a1');
insert into public.cook_diffs (cook_id, data, model) values (:'c_ref', '{"schemaVersion": 1, "changes": []}', 'test-model');
-- 鮑伯的想做指向 alice 的紀錄：c_ref（想做還在，有人參考）、c_ref_expired（想做已到期，會先被刪）
insert into public.wishes (id, user_id, title, source_cook_id, deleted_at) values
  (:'w_ref', :'bob', '想做阿麗的', :'c_ref', null),
  (:'w_expired', :'bob', '想做阿麗的（已刪除很久）', :'c_ref_expired', now() - interval '31 days'),
  (:'w_recent', :'bob', '剛刪掉', null, now() - interval '3 days'),
  (:'w_live', :'bob', '還在', null, null);

select is(private.cook_is_referenced(:'c_ref'), true, 'cook_is_referenced：有人的想做指向它');
select is(private.cook_is_referenced(:'c_gone'), false, 'cook_is_referenced：沒人參考');

select lives_ok($$select private.run_daily_maintenance()$$, '每日維護可以跑');
select is((select count(*)::int from public.error_logs where kind = 'daily_maintenance_ok'), 1, '每一步都成功');

-- 想做
select is((select count(*)::int from public.wishes where id = :'w_expired'), 0, '到期的想做整筆刪除');
select is((select count(*)::int from public.wishes where id in (:'w_recent', :'w_live', :'w_ref')), 3, '還沒到期與沒刪除的想做不動');

-- 沒有人參考：整筆刪除
select is((select count(*)::int from public.cooks where id = :'c_gone'), 0, '到期沒人參考的紀錄整筆刪除');
select is((select count(*)::int from public.photos where owner_id = :'c_gone'), 0, '照片資料列一起刪');
select is((select count(*)::int from public.versions where id = :'v_gone'), 0, '版本空了就一起刪');
select is((select count(*)::int from public.cooks where id = :'c_keep_old'), 0, '同一個版本到期的那筆也刪除');
select is((select count(*)::int from public.versions where id = :'v_keep'), 1, '版本還有紀錄就留著');
select is((select count(*)::int from public.cooks where id in (:'c_keep_live', :'c_recent')), 2, '還在的與剛刪掉的紀錄不動');

-- 想做先到期被刪掉，它參考的紀錄也能真正刪除
select is((select count(*)::int from public.cooks where id = :'c_ref_expired'), 0, '參考它的想做已到期刪除：整筆刪除');

-- 有人參考：留墓碑
select is((select title from public.cooks where id = :'c_ref'), '', '有人參考的紀錄：菜名清掉');
select is((select body from public.cooks where id = :'c_ref'), null, '內容清掉');
select isnt((select purged_at from public.cooks where id = :'c_ref'), null, '填 purged_at');
select isnt((select deleted_at from public.cooks where id = :'c_ref'), null, '還是刪除的狀態');
select is((select version_id from public.cooks where id = :'c_ref'), :'v_ref'::uuid, '保留版本');
select is((select count(*)::int from public.cook_sources where cook_id = :'c_ref'), 1, '保留血緣（來源）');
select is((select count(*)::int from public.photos where owner_id = :'c_ref'), 0, '墓碑的照片資料列刪除');
select is((select count(*)::int from public.cook_diffs where cook_id = :'c_ref'), 0, '墓碑的差異刪除');
select is((select starred_cook_id from public.versions where id = :'v_ref'), null, '標星指向墓碑時清掉');

select is((select count(*)::int from public.cooks where id = :'c_draft'), 1, '草稿不動');

select * from finish();
rollback;
