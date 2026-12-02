-- my_dishes 與 version_history：分組、代表照、各版本的名字、成長紀錄（16 第五節）
begin;
select plan(30);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as va_branch \gset
select private.uuid_v7() as vc \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as v_empty \gset
select private.uuid_v7() as vb \gset
select private.uuid_v7() as c_a1 \gset
select private.uuid_v7() as c_a2 \gset
select private.uuid_v7() as c_a3 \gset
select private.uuid_v7() as c_br \gset
select private.uuid_v7() as c_c1 \gset
select private.uuid_v7() as c_d1 \gset
select private.uuid_v7() as c_draft \gset
select private.uuid_v7() as c_del \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as p_a1 \gset
select private.uuid_v7() as p_a1b \gset
select private.uuid_v7() as p_a2 \gset
select private.uuid_v7() as p_c1 \gset
select private.uuid_v7() as a1 \gset
select 'aglio-olio' as dish \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', :'alice', p, s)
from (values (:'p_a1'), (:'p_a1b'), (:'p_a2'), (:'p_c1')) t (p), (values (''), ('_feed'), ('_thumb')) x (s);
insert into public.ancestors (id, key, url, kind, title, domain, fetch_status) values
  (:'a1', 'web:example.com/a', 'https://example.com/a', 'article', '參考的文章', 'example.com', 'ok');

-- 一道菜 A：兩個版本（原版有 dish_id、另開的快速版跟著）；菜 C：還沒對到字典的原版；菜 D：只有一筆
insert into public.versions (id, user_id, dish_id, dish_matched_by, created_at) values
  (:'va', :'alice', :'dish', 'dictionary', now() - interval '3 days'),
  (:'vc', :'alice', null, null, now() - interval '2 days'),
  (:'vd', :'alice', null, null, now() - interval '1 day'),
  (:'v_empty', :'alice', null, null, now()),
  (:'vb', :'bob', null, null, now());
insert into public.versions (id, user_id, dish_id, dish_matched_by, label, branched_from_version_id) values
  (:'va_branch', :'alice', :'dish', 'dictionary', '快速版', :'va');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, published_at, deleted_at) values
  (:'c_a1', :'alice', :'va', '蒜辣義大利麵', '2026-11-01', 'published', now() - interval '10 days', null),
  (:'c_a2', :'alice', :'va', '蒜辣義大利麵 2', '2026-11-10', 'published', now() - interval '9 days', null),
  (:'c_a3', :'alice', :'va', '蒜辣義大利麵 3', '2026-11-15', 'published', now() - interval '8 days', now()),
  (:'c_br', :'alice', :'va_branch', '懶人義大利麵', '2026-11-05', 'published', now() - interval '7 days', null),
  (:'c_c1', :'alice', :'vc', '怪菜', '2026-11-05', 'published', now() - interval '6 days', null),
  (:'c_d1', :'alice', :'vd', '炒青菜', '2026-11-20', 'published', now() - interval '5 days', null),
  (:'c_bob', :'bob', :'vb', '鮑伯的', '2026-11-20', 'published', now(), null);
insert into public.cooks (id, user_id, version_id, title, cooked_on) values (:'c_draft', :'alice', :'v_empty', '草稿', '2026-11-30');
insert into public.photos (id, user_id, owner_type, owner_id, sort_order, storage_path, feed_path, thumb_path, width, height) values
  (:'p_a1', :'alice', 'cook', :'c_a1', 0, format('users/%s/%s.webp', :'alice', :'p_a1'), format('users/%s/%s_feed.webp', :'alice', :'p_a1'), format('users/%s/%s_thumb.webp', :'alice', :'p_a1'), 100, 100),
  (:'p_a1b', :'alice', 'cook', :'c_a1', 1, format('users/%s/%s.webp', :'alice', :'p_a1b'), format('users/%s/%s_feed.webp', :'alice', :'p_a1b'), format('users/%s/%s_thumb.webp', :'alice', :'p_a1b'), 100, 100),
  (:'p_a2', :'alice', 'cook', :'c_a2', 0, format('users/%s/%s.webp', :'alice', :'p_a2'), format('users/%s/%s_feed.webp', :'alice', :'p_a2'), format('users/%s/%s_thumb.webp', :'alice', :'p_a2'), 100, 100),
  (:'p_c1', :'alice', 'cook', :'c_c1', 0, format('users/%s/%s.webp', :'alice', :'p_c1'), format('users/%s/%s_feed.webp', :'alice', :'p_c1'), format('users/%s/%s_thumb.webp', :'alice', :'p_c1'), 100, 100);
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'c_a2', 'ancestor', :'a1');
insert into public.cook_diffs (cook_id, data, ai_distance, model) values
  (:'c_a2', '{"schemaVersion": 1, "changes": [{"op": "less", "label": "少糖"}, {"op": "add", "label": "加蛋"}]}', 'tweak', 'test-model');

select tests.login_as(:'alice');

---------------------------------------------------------------------------
-- my_dishes
---------------------------------------------------------------------------
select is((select count(*)::int from public.my_dishes()), 3, '三道菜：有 dish_id 的一組、沒對到的原版各一組、一筆的一組（草稿與別人的不算）');
select is((select array_agg(group_key order by last_cooked_on desc) from public.my_dishes()), array[:'vd', :'dish', :'vc']::text[], '依最近一次由新到舊');
select is((select cook_count from public.my_dishes() where group_key = :'dish'), 3, '同一道菜的兩個版本一起算：刪除的不算');
select is((select dish_name from public.my_dishes() where group_key = :'dish'), (select name from public.dishes where id = 'aglio-olio'), '字典的菜名');
select is((select dish_name from public.my_dishes() where group_key = :'vc'), null, '沒對到字典：沒有字典菜名');
select is((select last_cook_id from public.my_dishes() where group_key = :'dish'), :'c_a2'::uuid, '最近一次（依 cooked_on）');
select is((select last_title from public.my_dishes() where group_key = :'dish'), '蒜辣義大利麵 2', '最近一次的菜名');
select is((select first_cooked_on from public.my_dishes() where group_key = :'dish'), '2026-11-01'::date, '第一次做的日期');
select is((select cover_cook_id from public.my_dishes() where group_key = :'dish'), :'c_a2'::uuid, '沒有星：代表照用最近一筆');
select is((select cover_photo_id from public.my_dishes() where group_key = :'dish'), :'p_a2'::uuid, '代表照是那一筆的第一張');
select is((select cover_thumb_path from public.my_dishes() where group_key = :'dish'), format('users/%s/%s_thumb.webp', :'alice', :'p_a2'), '回傳縮圖路徑');
select is((select jsonb_array_length(versions) from public.my_dishes() where group_key = :'dish'), 2, '兩個版本');
select is((select versions -> 0 ->> 'name' from public.my_dishes() where group_key = :'dish'), '蒜辣義大利麵 2', '沒有名稱的版本：用最近一筆的菜名');
select is((select versions -> 1 ->> 'name' from public.my_dishes() where group_key = :'dish'), '快速版', '另開的版本用 label');
select is((select (versions -> 1 ->> 'branched')::boolean from public.my_dishes() where group_key = :'dish'), true, '標示另開的版本');

select public.star_cook(:'va', :'c_a1');
select is((select cover_cook_id from public.my_dishes() where group_key = :'dish'), :'c_a1'::uuid, '有星：代表照用標星那一筆');
select is((select cover_photo_id from public.my_dishes() where group_key = :'dish'), :'p_a1'::uuid, '標星那一筆的第一張（sort_order 最小）');
select is((select versions -> 0 ->> 'name' from public.my_dishes() where group_key = :'dish'), '蒜辣義大利麵', '沒有名稱的版本：用標星那一筆的菜名');
select is((select cover_photo_id from public.my_dishes() where group_key = :'vd'), null, '沒有照片的沒有代表照');

---------------------------------------------------------------------------
-- version_history
---------------------------------------------------------------------------
select is((select array_agg(cook_id) from public.version_history(:'va')), array[:'c_a2', :'c_a1']::uuid[], '成長紀錄由新到舊，刪除的不算');
select is((select is_starred from public.version_history(:'va') where cook_id = :'c_a1'), true, '標星的標出來');
select is((select photo_count from public.version_history(:'va') where cook_id = :'c_a1'), 2, '照片張數');
select is((select sources -> 0 -> 'ancestor' ->> 'title' from public.version_history(:'va') where cook_id = :'c_a2'), '參考的文章', '參考了什麼：連結的標題');
select is((select diff -> 'labels' from public.version_history(:'va') where cook_id = :'c_a2'), '["少糖", "加蛋"]'::jsonb, '整理過的差異標籤');
select is((select diff ->> 'ai_distance' from public.version_history(:'va') where cook_id = :'c_a2'), 'tweak', '帶 AI 判斷的改多少');
select is((select diff from public.version_history(:'va') where cook_id = :'c_a1'), null, '還沒整理出來是 null');
select is((select count(*)::int from public.version_history(:'v_empty')), 0, '只有草稿的版本沒有紀錄');
select is((select count(*)::int from public.version_history(:'vb')), 0, '別人的版本讀不到');
select tests.logout();

select tests.login_as(:'bob');
select is((select count(*)::int from public.my_dishes()), 1, '另一個人只看得到自己的菜');
select tests.logout();
select is((select count(*)::int from public.my_dishes()), 0, '沒登入什麼都沒有');

select * from finish();
rollback;
