-- 紀錄的來源、外面的祖先、整理過的差異：跟著紀錄的可見範圍；App 只能讀（16 第四節）
begin;
select plan(26);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as ca \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as an_a \gset
select private.uuid_v7() as an_b \gset
select private.uuid_v7() as an_free \gset
select private.uuid_v7() as an_wish \gset

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'ca', :'alice', :'va', '阿麗的菜', '2026-11-20', 'published', now()),
  (:'cb', :'bob', :'vb', '鮑伯的菜', '2026-11-20', 'published', now());
insert into public.ancestors (id, key, url, kind, title, domain, fetch_status) values
  (:'an_a', 'youtube:aaaaaaaaaaa', 'https://www.youtube.com/watch?v=aaaaaaaaaaa', 'video', '阿麗看的影片', 'youtube.com', 'ok'),
  (:'an_b', 'web:example.com/b', 'https://example.com/b', 'article', '鮑伯看的文章', 'example.com', 'ok'),
  (:'an_free', 'web:example.com/free', 'https://example.com/free', 'article', '沒人用到', 'example.com', 'partial'),
  (:'an_wish', 'web:example.com/wish', 'https://example.com/wish', 'link', null, 'example.com', 'failed');
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'ca', 'ancestor', :'an_a'), (:'cb', 'ancestor', :'an_b');
insert into public.wishes (id, user_id, title, ancestor_id) values (private.uuid_v7(), :'alice', '想做的', :'an_wish');
insert into public.cook_diffs (cook_id, data, model) values
  (:'ca', '{"schemaVersion": 1, "changes": [{"op": "less", "ingredientId": "sugar", "label": "少糖"}]}', 'test-model'),
  (:'cb', '{"schemaVersion": 1, "changes": []}', 'test-model');

---------------------------------------------------------------------------
-- cook_sources、cook_diffs：跟著紀錄，只有本人
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select count(*)::int from public.cook_sources), 1, '只看得到自己紀錄的來源');
select is((select ancestor_id from public.cook_sources), :'an_a'::uuid, '來源指向自己用的祖先');
select is((select count(*)::int from public.cook_diffs), 1, '只看得到自己紀錄的差異');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from public.cook_sources where cook_id = :'ca'), 0, '看不到別人紀錄的來源');
select is((select count(*)::int from public.cook_diffs where cook_id = :'ca'), 0, '看不到別人紀錄的差異');
select tests.logout();

---------------------------------------------------------------------------
-- ancestors：自己的紀錄或想做用到的才看得到，不能列出全部
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select is((select array_agg(id order by id) from public.ancestors), (select array_agg(x order by x) from unnest(array[:'an_a', :'an_wish']::uuid[]) x), '看得到自己紀錄與自己想做用到的祖先');
select tests.logout();

select tests.login_as(:'bob');
select is((select array_agg(id) from public.ancestors), array[:'an_b']::uuid[], '只看得到自己紀錄用到的祖先');
select is((select count(*)::int from public.ancestors where id = :'an_free'), 0, '沒人用到的祖先看不到');
select tests.logout();

-- 紀錄軟刪除後，作者還看得到祖先（最近刪除）
update public.cooks set deleted_at = now() where id = :'ca';
select tests.login_as(:'alice');
select is((select count(*)::int from public.ancestors where id = :'an_a'), 1, '軟刪除的紀錄用到的祖先，作者還看得到');
select tests.logout();

---------------------------------------------------------------------------
-- App 不能直接寫；匿名讀不到
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok(format($$insert into public.cook_sources (cook_id, kind, ancestor_id) values ('%s', 'ancestor', '%s')$$, :'ca', :'an_free'),
  '42501', null, '不能直接新增來源');
select throws_ok($$delete from public.cook_sources$$, '42501', null, '不能直接刪除來源');
select throws_ok($$insert into public.ancestors (key, url, kind, domain, fetch_status) values ('web:x.com/a', 'https://x.com/a', 'link', 'x.com', 'ok')$$,
  '42501', null, '不能直接新增祖先');
select throws_ok($$update public.ancestors set title = '改'$$, '42501', null, '不能直接修改祖先');
select throws_ok(format($$insert into public.cook_diffs (cook_id, data, model) values ('%s', '{"schemaVersion": 1, "changes": []}', 'm')$$, :'ca'),
  '42501', null, '不能直接新增差異');
select throws_ok($$update public.cook_diffs set stale = true$$, '42501', null, '不能直接修改差異');
select tests.logout();

set local role anon;
select throws_ok($$select * from public.ancestors$$, '42501', null, '匿名不能讀祖先');
select throws_ok($$select * from public.cook_sources$$, '42501', null, '匿名不能讀來源');
select throws_ok($$select * from public.cook_diffs$$, '42501', null, '匿名不能讀差異');
reset role;

---------------------------------------------------------------------------
-- 檢查約束
---------------------------------------------------------------------------
select throws_ok(format($$insert into public.cook_sources (cook_id, kind, ancestor_id) values ('%s', 'continue', null)$$, :'cb'),
  '23514', null, 'continue 要有來源紀錄');
select throws_ok(format($$insert into public.cook_sources (cook_id, kind) values ('%s', 'ancestor')$$, :'cb'),
  '23514', null, 'ancestor 要有祖先');
select throws_ok(format($$insert into public.cook_sources (cook_id, kind, ancestor_id) values ('%s', 'ancestor', '%s')$$, :'cb', :'an_b'),
  '23505', null, '同一個來源只記一次');
select throws_ok(format($$insert into public.ancestors (key, url, kind, domain, fetch_status) values ('web:example.com/b', 'https://example.com/b2', 'link', 'example.com', 'ok')$$),
  '23505', null, '同一個鍵值只有一個祖先');
select throws_ok($$insert into public.ancestors (key, url, kind, domain, fetch_status) values ('web:x', 'javascript:alert(1)', 'link', 'x', 'ok')$$,
  '23514', null, '祖先的網址只收 http／https');
select throws_ok($$insert into public.ancestors (key, url, kind, domain, fetch_status) values ('web:y', 'https://y.com', 'recipe-book', 'y.com', 'ok')$$,
  '23514', null, '祖先的類型只收四種');
select throws_ok(format($$insert into public.cook_diffs (cook_id, data, model) values ('%s', '{"schemaVersion": 2, "changes": []}', 'm')$$, :'cb'),
  '23514', null, '差異的 schemaVersion 不對');
select throws_ok(format($$insert into public.cook_diffs (cook_id, data, model) values ('%s', '{"schemaVersion": 1, "changes": [{"op": "magic", "label": "x"}]}', 'm')$$, :'cb'),
  '23514', null, '差異的 op 不在清單裡');

select * from finish();
rollback;
