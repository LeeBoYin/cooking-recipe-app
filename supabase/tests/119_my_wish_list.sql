-- 想做的清單一次讀完：my_wish_list
-- a 的想做：W1（網址，朋友 b 也想做）、W2（從 b 的紀錄收進來）、W3（從陌生人 s 的紀錄收進來）、W4（寫出紀錄 CA）、W9 已刪除
begin;
select plan(17);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('s@zhusha.test') as s \gset
select private.uuid_v7() as an \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w4 \gset
select private.uuid_v7() as w9 \gset
select private.uuid_v7() as wb \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as vs \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as cs \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
values (least(:'a'::uuid, :'b'::uuid), greatest(:'a'::uuid, :'b'::uuid), 'accepted', :'a', 'invite', now());
update public.user_identities set display_name = '阿比' where user_id = :'b';

insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'an', 'web:example.com/cwm', 'https://example.com/cwm', 'article', 'example.com', 'ok');
insert into public.versions (id, user_id, venue_user_id) values (:'vb', :'b', :'b'), (:'vs', :'s', :'s'), (:'va', :'a', :'a');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cb', :'b', :'vb', 'B的蛋餅', '2026-11-20', 'published', 'friends', now()),
  (:'cs', :'s', :'vs', '陌生人的湯', '2026-11-20', 'published', 'friends', now()),
  (:'ca', :'a', :'va', '我的滷肉', '2026-11-21', 'published', 'private', now());
insert into storage.objects (bucket_id, name)
select 'photos', 'users/' || :'b' || '/' || p || s || '.webp' from (values (:'p1'), (:'p2')) x(p), (values (''), ('_feed'), ('_thumb')) y(s);
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height)
select x.id::uuid, :'b', 'cook', :'cb', x.n, 'users/' || :'b' || '/' || x.id || '.webp', 'users/' || :'b' || '/' || x.id || '_feed.webp', 'users/' || :'b' || '/' || x.id || '_thumb.webp', 100, 100
from (values (:'p2', 1), (:'p1', 0)) x(id, n);

insert into public.wishes (id, user_id, title, note, ancestor_id, source_cook_id, cooked_cook_id, shared_to_feed, deleted_at, created_at) values
  (:'w1', :'a', '茶碗蒸', 'A的私人備註', :'an', null, null, false, null, now() - interval '1 hour'),
  (:'w2', :'a', '蛋餅', null, null, :'cb', null, false, null, now() - interval '2 hours'),
  (:'w3', :'a', '神秘的湯', null, null, :'cs', null, false, null, now() - interval '3 hours'),
  (:'w4', :'a', '滷肉', null, null, null, :'ca', false, null, now() - interval '4 hours'),
  (:'w9', :'a', '刪掉的', null, null, null, null, false, now(), now()),
  (:'wb', :'b', '茶碗蒸', 'B的私人備註', :'an', null, null, true, null, now());

select tests.login_as(:'a');
create temp table r as select *, row_number() over () as n from public.my_wish_list();
select is((select array_agg((wish ->> 'id')::uuid order by n) from r), array[:'w1', :'w2', :'w3', :'w4']::uuid[], '只有自己沒刪除的，新的在前');
select is((select wish ->> 'note' from r where n = 1), 'A的私人備註', '自己的備註讀得到');
select is((select ancestor ->> 'url' from r where n = 1), 'https://example.com/cwm', '帶著來源的網址');
select is((select ancestor from r where n = 2), null, '沒有網址是 null');
select is((select (companions ->> 'also_count')::int from r where n = 1), 1, '朋友也想做');
select is((select companions -> 'also_names' ->> 0 from r where n = 1), '阿比', '也想做的名字');
select is((select companions -> 'also_count' from r where n = 1), (select to_jsonb(also_count) from public.wish_list_social(array[:'w1'::uuid])), '和 wish_list_social 相同');
select is((select source ->> 'title' from r where n = 2), 'B的蛋餅', '來源紀錄的標題');
select is((select source ->> 'author_name' from r where n = 2), '阿比', '來源紀錄的作者');
select is((select (source ->> 'mine')::boolean from r where n = 2), false, '不是自己的');
select is((select source ->> 'thumb_path' from r where n = 2), 'users/' || :'b' || '/' || :'p1' || '_thumb.webp', '代表照是第一張');
select is((select source from r where n = 3), null, '看不到的紀錄不回傳');
select is((select cooked ->> 'cooked_on' from r where n = 4), '2026-11-21', '做出來的紀錄');
select is((select (cooked ->> 'mine')::boolean from r where n = 4), true, '做出來的是自己的');

select tests.login_as(:'s');
select is((select count(*)::int from public.my_wish_list()), 0, '別人看不到');

reset role;
select is(has_function_privilege('anon', 'public.my_wish_list()', 'execute'), false, '沒登入不能呼叫');
-- 時區：預設值不查時區表，亂寫的照樣擋下
select throws_ok(format($$update public.user_settings set timezone = 'Mars/Olympus' where user_id = %L$$, :'a'), '22023', null, '無效的時區照樣擋下');

select * from finish();
rollback;
