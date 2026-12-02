-- 1-18 用了：cook_sources 的 uses、檢查規則、不進族譜與 posts、cook_uses 讀取、來源被刪除後的行為
begin;
select plan(39);

create function tests.error_of(p_sql text)
returns text
language plpgsql
as $$
declare
  v_state text;
  v_msg text;
  v_detail text;
begin
  execute p_sql;
  return 'no error';
exception when others then
  get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
  return v_state || ': ' || v_msg || coalesce(' / ' || v_detail, '');
end;
$$;
grant execute on function tests.error_of(text) to authenticated;

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as v_new \gset
select private.uuid_v7() as a1 \gset
select private.uuid_v7() as a2 \gset
select private.uuid_v7() as a_late \gset
select private.uuid_v7() as a_del \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as d2 \gset
select private.uuid_v7() as d3 \gset
select private.uuid_v7() as d4 \gset
select private.uuid_v7() as p2 \gset
select private.uuid_v7() as p3 \gset
select private.uuid_v7() as p4 \gset
select private.uuid_v7() as an1 \gset
select private.uuid_v7() as s1 \gset
select private.uuid_v7() as s2 \gset
select private.uuid_v7() as s3 \gset
select private.uuid_v7() as s4 \gset
select private.uuid_v7() as s5 \gset
select private.uuid_v7() as s6 \gset
select private.uuid_v7() as v2 \gset
select private.uuid_v7() as v3 \gset
select private.uuid_v7() as v4 \gset
select private.uuid_v7() as x1 \gset
select private.uuid_v7() as x2 \gset
select private.uuid_v7() as x3 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p2'), (:'p3'), (:'p4')) t (p), (values (''), ('_feed'), ('_thumb')) x (s);
insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'an1', 'web:example.com/u', 'https://example.com/u', 'article', 'example.com', 'ok');

insert into public.versions (id, user_id) values (:'va', :'alice'), (:'vb', :'bob');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at) values
  (:'a1', :'alice', :'va', '青醬', '2026-11-20', 'published', now()),
  (:'a2', :'alice', :'va', '肉燥', '2026-11-25', 'published', now()),
  (:'a_late', :'alice', :'va', '晚做的', '2026-12-01', 'published', now()),
  (:'a_del', :'alice', :'va', '會刪掉的', '2026-11-10', 'published', now()),
  (:'c_bob', :'bob', :'vb', '鮑伯的', '2026-11-01', 'published', now()),
  (:'s1', :'alice', :'va', 'S1', '2026-10-01', 'published', now()),
  (:'s2', :'alice', :'va', 'S2', '2026-10-02', 'published', now()),
  (:'s3', :'alice', :'va', 'S3', '2026-10-03', 'published', now()),
  (:'s4', :'alice', :'va', 'S4', '2026-10-04', 'published', now()),
  (:'s5', :'alice', :'va', 'S5', '2026-10-05', 'published', now()),
  (:'s6', :'alice', :'va', 'S6', '2026-10-06', 'published', now()),
  (:'x1', :'alice', :'va', 'X1', '2026-09-01', 'published', now()),
  (:'x2', :'alice', :'va', 'X2', '2026-09-01', 'published', now()),
  (:'x3', :'alice', :'va', 'X3', '2026-09-01', 'published', now());
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_draft', :'alice', '草稿', '2026-11-27');

select tests.login_as(:'alice');
select count(*)::int as posts_before from public.posts \gset
select count(*)::int as versions_before from public.versions \gset

---------------------------------------------------------------------------
-- 加進去
---------------------------------------------------------------------------
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "ancestor", "ancestor_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a1', :'an1'), '已發佈的補寫：用了自己更早的一筆');
select is((select count(*)::int from public.cook_sources where cook_id = :'a2' and kind = 'uses' and source_cook_id = :'a1'), 1, '存進去了');
select is((select count(*)::int from public.cook_sources where cook_id = :'a2' and kind = 'ancestor'), 1, '連結也在');
select lives_ok(format($$select public.save_cook('%s', '%s', '{}', null, null, '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'c_draft', (select updated_at from public.cooks where id = :'c_draft'), :'a1'), '草稿也可以用');
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "ancestor", "ancestor_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a1', :'an1'), '同一份清單再送一次沒事');
select is((select count(*)::int from public.cook_sources where cook_id = :'a2' and kind = 'uses'), 1, '沒有重複');

---------------------------------------------------------------------------
-- 擋下來
---------------------------------------------------------------------------
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'c_bob')), '23514: source_invalid / not_found', '別人的紀錄（階段一）');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'c_draft')), '23514: source_invalid / not_found', '草稿不能被用');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), private.uuid_v7())), '23514: source_invalid / not_found', '不存在的紀錄');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a_late')), '23514: source_invalid / too_late', '比這一筆晚做的');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a2')), '23514: source_invalid / self', '自己本身');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}, {"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a1', :'a1')), '23514: source_invalid / duplicate', '重複');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '%s')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'),
  (select jsonb_agg(jsonb_build_object('kind', 'uses', 'source_cook_id', x))::text from unnest(array[:'s1', :'s2', :'s3', :'s4', :'s5', :'s6']::uuid[]) x))),
  '23514: source_invalid / too_many', '第 6 個');
select lives_ok(format($$select public.update_cook('%s', '%s', '{}', '%s')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'),
  (select jsonb_agg(jsonb_build_object('kind', 'uses', 'source_cook_id', x))::text from unnest(array[:'s1', :'s2', :'s3', :'s4', :'s5']::uuid[]) x)), '剛好 5 個可以');
select is((select count(*)::int from public.cook_sources where cook_id = :'a2' and kind = 'uses'), 5, '清單整份換掉：5 個');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a1')), 'no error', '換回一個');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{"cooked_on": "2026-11-15"}')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'))), '23514: source_invalid / too_late', '把這一筆改到比來源更早也擋');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{"cooked_on": "2026-11-15"}', '[]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'))), 'no error', '同時拿掉來源就可以改日期');
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{"cooked_on": "2026-11-25"}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'a2', (select updated_at from public.cooks where id = :'a2'), :'a1')), 'no error', '日期改回來、再用一次');

---------------------------------------------------------------------------
-- 不繞成環
---------------------------------------------------------------------------
select public.update_cook(:'x1', (select updated_at from public.cooks where id = :'x1'), '{}', format('[{"kind": "uses", "source_cook_id": "%s"}]', :'x2')::jsonb);
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'x2', (select updated_at from public.cooks where id = :'x2'), :'x1')), '23514: source_invalid / cycle', '同一天的兩筆互相用：擋');
select public.update_cook(:'x2', (select updated_at from public.cooks where id = :'x2'), '{}', format('[{"kind": "uses", "source_cook_id": "%s"}]', :'x3')::jsonb);
select is(tests.error_of(format($$select public.update_cook('%s', '%s', '{}', '[{"kind": "uses", "source_cook_id": "%s"}]')$$,
  :'x3', (select updated_at from public.cooks where id = :'x3'), :'x1')), '23514: source_invalid / cycle', '三筆繞一圈：擋');

---------------------------------------------------------------------------
-- 不進族譜、不影響動態
---------------------------------------------------------------------------
select is((select count(*)::int from public.posts), :posts_before, '用了不會讓 posts 多出東西');
select is((select count(*)::int from public.versions), :versions_before, '版本沒變');
select is((select count(*)::int from public.versions where continued_from_cook_id is not null), 0, '族譜（接著做）沒有被用了影響');

---------------------------------------------------------------------------
-- 發佈時再檢查
---------------------------------------------------------------------------
select public.save_cook(:'d2', null, '{"title": "有用到的", "cooked_on": "2026-11-26"}', format('{"id": "%s", "new": true}', :'v2')::jsonb,
  format('[{"id": "%s", "width": 800, "height": 600}]', :'p2')::jsonb, format('[{"kind": "uses", "source_cook_id": "%s"}]', :'a1')::jsonb);
select is(tests.error_of(format($$select public.publish_cook('%s')$$, :'d2')), 'no error', '發佈：用了的來源都還在');
select is((select count(*)::int from public.cook_sources where cook_id = :'d2' and kind = 'uses'), 1, '發佈後還在');

select public.save_cook(:'d3', null, '{"title": "來源被刪掉", "cooked_on": "2026-11-26"}', format('{"id": "%s", "new": true}', :'v3')::jsonb,
  format('[{"id": "%s", "width": 800, "height": 600}]', :'p3')::jsonb, format('[{"kind": "uses", "source_cook_id": "%s"}]', :'a_del')::jsonb);
select public.delete_cook(:'a_del');
select is(tests.error_of(format($$select public.publish_cook('%s')$$, :'d3')), 'no error', '發佈：來源在草稿放著時被刪掉，不擋');
select is((select count(*)::int from public.cook_sources where cook_id = :'d3' and kind = 'uses'), 0, '已刪除的來源在發佈時拿掉');

select public.save_cook(:'d4', null, '{"title": "來源改晚了", "cooked_on": "2026-11-26"}', format('{"id": "%s", "new": true}', :'v4')::jsonb,
  format('[{"id": "%s", "width": 800, "height": 600}]', :'p4')::jsonb, format('[{"kind": "uses", "source_cook_id": "%s"}]', :'s1')::jsonb);
select public.update_cook(:'s1', (select updated_at from public.cooks where id = :'s1'), '{"cooked_on": "2026-12-01"}');
select is(tests.error_of(format($$select public.publish_cook('%s')$$, :'d4')), '23514: source_invalid / too_late', '發佈：來源後來改到比這一筆晚，擋下');

---------------------------------------------------------------------------
-- 讀取：用了與用在
---------------------------------------------------------------------------
select is((select count(*)::int from public.cook_uses(:'a2') where direction = 'uses'), 1, 'a2 用了 1 筆');
select is((select title from public.cook_uses(:'a2') where direction = 'uses'), '青醬', '帶菜名');
select is((select count(*)::int from public.cook_uses(:'c_draft') where direction = 'uses'), 1, '草稿的作者讀得到草稿的用了');
select is((select count(*)::int from public.cook_uses(:'a1') where direction = 'used_in'), 2, '青醬被 2 筆用在（a2、d2）');
select is((select count(*)::int from public.cook_uses(:'a1') where direction = 'used_in' and cook_id = :'c_draft'), 0, '用在不列草稿');

select tests.login_as(:'bob');
select is((select count(*)::int from public.cook_uses(:'a1')), 0, '別人（階段一）看不到這一筆，什麼都沒有');
select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- 來源被刪除之後
---------------------------------------------------------------------------
select public.delete_cook(:'a1');
select is((select is_deleted from public.cook_uses(:'a2') where direction = 'uses'), true, '來源軟刪除：顯示已刪除');
select is((select title from public.cook_uses(:'a2') where direction = 'uses'), null, '已刪除的不給菜名');
select tests.logout();
delete from public.cooks where id = :'a1';
select tests.login_as(:'alice');
select is((select is_deleted from public.cook_uses(:'a2') where direction = 'uses'), true, '來源整筆刪除：這一列留著、顯示已刪除');
select is((select count(*)::int from public.cook_sources where cook_id = :'a2' and kind = 'uses' and source_cook_id is null), 1, '來源欄位清成空');

select * from finish();
rollback;
