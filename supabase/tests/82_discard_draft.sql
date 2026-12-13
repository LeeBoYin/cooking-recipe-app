-- discard_draft（2-45）：丟棄草稿只能刪還是草稿的紀錄
begin;
select plan(17);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as v_new \gset
select private.uuid_v7() as c_pub \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_changed \gset
select private.uuid_v7() as c_plain \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as p_pub \gset
select private.uuid_v7() as p_draft \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p_pub'), (:'p_draft')) x (p), (values (''), ('_feed'), ('_thumb')) y (s);
insert into public.cooks (id, user_id, title, cooked_on) values (:'c_bob', :'bob', '鮑伯的草稿', '2026-11-27');

select tests.login_as(:'alice');

-- A 裝置開著草稿，B 裝置繼續寫並發佈
select public.save_cook(:'c_pub', null, '{"title": "紅燒肉"}', format('{"id": "%s", "new": true}', private.uuid_v7())::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p_pub')::jsonb);
select updated_at as draft_at from public.cooks where id = :'c_pub' \gset
select public.publish_cook(:'c_pub', :'draft_at');

select throws_ok(format($$select public.discard_draft('%s')$$, :'c_pub'), '23514', 'cook_not_draft', '已發佈的不能用丟棄草稿刪掉');
select throws_ok(format($$select public.discard_draft('%s', '%s')$$, :'c_pub', :'draft_at'), '23514', 'cook_not_draft',
  '帶著發佈前讀到的 updated_at 也一樣');
select is((select status from public.cooks where id = :'c_pub' and deleted_at is null), 'published', '紀錄還在、沒進最近刪除');
select is((select count(*)::int from public.photos where owner_id = :'c_pub'), 1, '照片還在');

-- 已發佈又刪除的，也不會被丟棄草稿真的刪掉
select public.delete_cook(:'c_pub');
select throws_ok(format($$select public.discard_draft('%s')$$, :'c_pub'), '23514', 'cook_not_draft', '最近刪除裡的不能丟棄');
select is((select count(*)::int from public.cooks where id = :'c_pub'), 1, '資料列還在，可以復原');

-- 別台裝置改過的草稿
select public.save_cook(:'c_changed', null, '{"title": "改過的"}');
select throws_ok(format($$select public.discard_draft('%s', '%s')$$, :'c_changed',
  (select updated_at - interval '1 second' from public.cooks where id = :'c_changed')),
  'P0001', 'cook_conflict', 'updated_at 不一致就不刪');
select is((select count(*)::int from public.cooks where id = :'c_changed'), 1, '草稿還在');

-- 草稿照常丟棄
select public.save_cook(:'c_draft', null, '{"title": "草稿"}', format('{"id": "%s", "new": true}', :'v_new')::jsonb,
  format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p_draft')::jsonb);
select lives_ok(format($$select public.discard_draft('%s', '%s')$$, :'c_draft',
  (select updated_at from public.cooks where id = :'c_draft')), 'updated_at 一致：丟棄草稿');
select is((select count(*)::int from public.cooks where id = :'c_draft'), 0, '草稿直接真正刪除');
select is((select count(*)::int from public.photos where owner_id = :'c_draft'), 0, '照片資料列一起刪');
select is((select count(*)::int from public.versions where id = :'v_new'), 0, '沒有其他紀錄的新版本一起刪');
select public.save_cook(:'c_plain', null, '{"title": "草稿二"}');
select lives_ok(format($$select public.discard_draft('%s')$$, :'c_plain'), '不帶 updated_at 也能丟棄');
select throws_ok(format($$select public.discard_draft('%s')$$, :'c_plain'), 'P0002', 'cook_not_found', '已經丟棄的：找不到');

select throws_ok(format($$select public.discard_draft('%s')$$, :'c_bob'), 'P0002', 'cook_not_found', '不能丟別人的草稿');

select tests.logout();
select is((select count(*)::int from public.cooks where id = :'c_bob'), 1, '別人的草稿還在');
select throws_ok(format($$select public.discard_draft('%s')$$, :'c_changed'), '42501', null, '沒登入不能丟棄');

select * from finish();
rollback;
