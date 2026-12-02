-- update_cook、star_cook、set_version_label、delete_cook、restore_cook（16 第五節）
begin;
select plan(45);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as va2 \gset
select private.uuid_v7() as v_branch \gset
select private.uuid_v7() as v_draft \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c_other_version \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_draft2 \gset
select private.uuid_v7() as c_deleted \gset
select private.uuid_v7() as c_old_deleted \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as p_draft \gset
select private.uuid_v7() as a1 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', :'p_draft', s) from (values (''), ('_feed'), ('_thumb')) x (s);
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'a1', 'web:example.com/a', 'https://example.com/a', 'article', 'example.com', 'ok');

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'va2', :'alice'), (:'vb', :'bob');
insert into public.versions (id, user_id, label, branched_from_version_id) values (:'v_branch', :'alice', '快速版', :'va');
insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at) values
  (:'c1', :'alice', :'va', '紅燒肉', '先炒糖色', '2026-11-20', 'published', now()),
  (:'c2', :'alice', :'va', '紅燒肉', null, '2026-11-25', 'published', now()),
  (:'c_other_version', :'alice', :'va2', '另一道', null, '2026-11-26', 'published', now()),
  (:'c_bob', :'bob', :'vb', '鮑伯的', null, '2026-11-20', 'published', now());
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, deleted_at) values
  (:'c_deleted', :'alice', :'va', '刪掉的', '2026-11-01', 'published', now(), now()),
  (:'c_old_deleted', :'alice', :'va', '很久以前刪掉的', '2026-01-01', 'published', now(), now() - interval '31 days');
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_draft', :'alice', '草稿', '2026-11-27');
insert into public.cook_diffs (cook_id, data, model) values (:'c1', '{"schemaVersion": 1, "changes": []}', 'test-model');

select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- update_cook：發佈後補寫
---------------------------------------------------------------------------
select is((select edited_at from public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"visibility": "private"}')), null,
  '只改誰看得到：不算補寫文字');
select is((select stale from public.cook_diffs where cook_id = :'c1'), false, '沒改文字：差異不標 stale');
select isnt((select edited_at from public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'),
  '{"body": "先炒糖色，再加水小火燉一小時", "cooked_on": "2026-11-21"}')), null, '補寫做法：填 edited_at');
select is((select stale from public.cook_diffs where cook_id = :'c1'), true, '文字改了：差異標成 stale');
select is((select cooked_on from public.cooks where id = :'c1'), '2026-11-21'::date, '日期也改了');
select is((select title from public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"title": " 東坡肉 "}')), '東坡肉', '菜名可以改');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": "x"}')$$, :'c1', (select updated_at - interval '1 second' from public.cooks where id = :'c1')),
  'P0001', 'cook_conflict', 'updated_at 不一致就拒絕');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": "  "}')$$, :'c1', (select updated_at from public.cooks where id = :'c1')),
  '23514', 'cook_incomplete', '菜名不能清空');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": null}')$$, :'c1', (select updated_at from public.cooks where id = :'c1')),
  '22023', null, '菜名不能是 null');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": "x"}')$$, :'c_draft', (select updated_at from public.cooks where id = :'c_draft')),
  '23514', 'cook_not_editable', '草稿要用 save_cook');
select throws_ok(format($$select public.update_cook('%s', '%s', '{"title": "x"}')$$, :'c_deleted', (select updated_at from public.cooks where id = :'c_deleted')),
  '23514', 'cook_not_editable', '刪除的不能改');
select throws_ok(format($$select public.update_cook('%s', now(), '{"title": "x"}')$$, :'c_bob'), 'P0002', 'cook_not_found', '不能改別人的紀錄');
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "ancestor", "ancestor_id": "%s"}]')$$,
  :'c2', (select updated_at from public.cooks where id = :'c2'), :'a1'), '補參考連結');
select is((select count(*)::int from public.cook_sources where cook_id = :'c2'), 1, '連結存進去');
select is((select edited_at from public.cooks where id = :'c2'), null, '只改連結不算補寫文字');

---------------------------------------------------------------------------
-- star_cook
---------------------------------------------------------------------------
select is((select starred_cook_id from public.star_cook(:'va', :'c1')), :'c1'::uuid, '標星');
select is((select starred_cook_id from public.star_cook(:'va', :'c2')), :'c2'::uuid, '換一顆星：同時只有一顆');
select throws_ok(format($$select public.star_cook('%s', '%s')$$, :'va', :'c_other_version'), '23514', 'cook_not_in_version', '紀錄要屬於這個版本');
select throws_ok(format($$select public.star_cook('%s', '%s')$$, :'va', :'c_draft'), '23514', 'cook_not_in_version', '草稿不能標星');
select throws_ok(format($$select public.star_cook('%s', '%s')$$, :'va', :'c_deleted'), '23514', 'cook_not_in_version', '刪除的不能標星');
select throws_ok(format($$select public.star_cook('%s', '%s')$$, :'vb', :'c_bob'), 'P0002', 'version_not_found', '不能替別人的版本標星');
select is((select starred_cook_id from public.star_cook(:'va', null)), null, '拿掉星');

---------------------------------------------------------------------------
-- set_version_label
---------------------------------------------------------------------------
select is((select label from public.set_version_label(:'va', '  媽媽的做法 ')), '媽媽的做法', '改版本名稱');
select is((select label from public.set_version_label(:'va', '')), null, '預設的版本可以拿掉名稱');
select throws_ok(format($$select public.set_version_label('%s', '')$$, :'v_branch'), '23514', 'version_label_required', '另開的版本不能沒有名字');
select is((select label from public.set_version_label(:'v_branch', '懶人版')), '懶人版', '另開的版本可以改名');
select throws_ok(format($$select public.set_version_label('%s', repeat('字', 21))$$, :'va'), '22001', null, '名稱超過 20 字');
select throws_ok(format($$select public.set_version_label('%s', 'x')$$, :'vb'), 'P0002', 'version_not_found', '不能改別人的版本');

---------------------------------------------------------------------------
-- delete_cook、restore_cook
---------------------------------------------------------------------------
select lives_ok(format($$select public.delete_cook('%s')$$, :'c2'), '刪除已發佈的紀錄（軟刪除）');
select isnt((select deleted_at from public.cooks where id = :'c2'), null, '填 deleted_at，資料還在');
select lives_ok(format($$select public.delete_cook('%s')$$, :'c2'), '重送沒有影響');
select is((select deleted_at is null from public.restore_cook(:'c2')), true, '保留期限內復原');
select is((select deleted_at is null from public.restore_cook(:'c2')), true, '沒刪除的復原：直接回傳');
select throws_ok(format($$select public.restore_cook('%s')$$, :'c_old_deleted'), '23514', 'cook_not_restorable', '超過保留期限不能復原');
select throws_ok(format($$select public.restore_cook('%s')$$, :'c_bob'), 'P0002', 'cook_not_found', '不能復原別人的');
select throws_ok(format($$select public.delete_cook('%s')$$, :'c_bob'), 'P0002', 'cook_not_found', '不能刪別人的');

-- 草稿：直接真正刪除，照片資料列與空的新版本一起刪
select public.save_cook(:'c_draft2', null, '{"title": "草稿二"}', format('{"id": "%s", "new": true}', :'v_draft')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p_draft')::jsonb);
select is((select count(*)::int from public.photos where owner_id = :'c_draft2'), 1, '草稿有一張照片');
select lives_ok(format($$select public.delete_cook('%s')$$, :'c_draft2'), '丟棄草稿');
select is((select count(*)::int from public.cooks where id = :'c_draft2'), 0, '草稿直接真正刪除');
select is((select count(*)::int from public.photos where owner_id = :'c_draft2'), 0, '照片資料列一起刪');
select is((select count(*)::int from public.versions where id = :'v_draft'), 0, '沒有其他紀錄的新版本一起刪');
select lives_ok(format($$select public.delete_cook('%s')$$, :'c_draft'), '沒有版本的草稿也能丟棄');
select is((select count(*)::int from public.versions where id = :'va'), 1, '有其他紀錄的版本不受影響');

select tests.logout();
select throws_ok(format($$select public.delete_cook('%s')$$, :'c1'), '42501', null, '沒登入不能刪');
select throws_ok(format($$select public.star_cook('%s', null)$$, :'va'), '42501', null, '沒登入不能標星');

select * from finish();
rollback;
