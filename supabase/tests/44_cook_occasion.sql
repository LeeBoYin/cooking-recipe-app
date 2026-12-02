-- 1-17 這一次的名字：cooks.occasion 的存取、長度、清空、補寫、給 AI（02 A、05 Cook、16 save_cook／update_cook）
begin;
select plan(22);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as v1 \gset
select private.uuid_v7() as v2 \gset
select private.uuid_v7() as p1 \gset
select private.uuid_v7() as p2 \gset

insert into storage.objects (bucket_id, name)
select 'photos', format('users/%s/%s%s.webp', u, p, s)
from (values (:'alice'::text, :'p1'), (:'alice', :'p2')) t (u, p),
     (values (''), ('_feed'), ('_thumb')) x (s);

-- 系統設定
select is((select (text_limits ->> 'occasion')::int from public.app_config), 20, '這一次的名字上限預設 20 字');
select throws_ok($$update public.app_config set text_limits = text_limits - 'occasion'$$, '23514', null, '文字長度上限要帶 occasion');

select tests.login_as(:'alice');

-- 新增草稿
select is((select occasion from public.save_cook(:'c1', null, '{"title": "滷肉飯", "occasion": "  颱風天 "}')), '颱風天', '新增草稿帶 occasion、去頭尾空白');
select is((select occasion from public.save_cook(:'c2', null, '{"title": "滷肉飯"}')), null, '沒帶就是 null');
select is((select occasion from public.cooks where id = :'c2'), null, '沒帶存成 null');

-- 更新草稿：沒帶不動、空字串存 null、換行收成空白
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"body": "先炒糖色"}')), '颱風天', '沒帶 occasion 不動');
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "阿嬤\n生日"}')), '阿嬤 生日', '換行收成空白');
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "   "}')), null, '只有空白存成 null');
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "颱風天"}')), '颱風天', '再寫回去');
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": null}')), null, 'null 是清掉');
select is((select occasion from public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "颱風天"}')), '颱風天', '再寫回去（發佈用）');

-- 長度
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), jsonb_build_object('occasion', repeat('字', 20)))$$, :'c1', :'c1'), '剛好 20 字');
select throws_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), jsonb_build_object('occasion', repeat('字', 21)))$$, :'c1', :'c1'), '22001', null, '超過 20 字');
select throws_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"occasion": 5}')$$, :'c1', :'c1'), null, null, '格式錯誤（不是文字）被擋');
select lives_ok(format($$select public.save_cook('%s', (select updated_at from public.cooks where id = '%s'), '{"occasion": "颱風天"}')$$, :'c1', :'c1'), '改回合法的值');

-- 直接寫表被擋（App 只能讀）
select throws_ok(format($$update public.cooks set occasion = 'x' where id = '%s'$$, :'c1'), '42501', null, 'App 不能直接改 occasion');

-- 發佈後補寫
select public.save_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"body": "冰糖炒出糖色"}',
  format('{"id": "%s", "new": true}', :'v1')::jsonb, format('[{"id": "%s", "width": 1600, "height": 1200}]', :'p1')::jsonb);
select public.publish_cook(:'c1');
select is((select occasion from public.cooks where id = :'c1'), '颱風天', '發佈後 occasion 還在');
select is((select occasion from public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "阿美家"}')), '阿美家', '發佈後可以補寫');
select ok((select edited_at is not null from public.cooks where id = :'c1'), '改 occasion 算文字改了，填 edited_at');
select throws_ok(format($$select public.update_cook('%s', (select updated_at from public.cooks where id = '%s'), jsonb_build_object('occasion', repeat('字', 21)))$$, :'c1', :'c1'), '22001', null, '補寫也檢查長度');
select is((select occasion from public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": null}')), null, '補寫可以清掉');

-- 給 AI
select public.update_cook(:'c1', (select updated_at from public.cooks where id = :'c1'), '{"occasion": "颱風天"}');
select tests.logout();
update public.background_jobs set run_after = now() where dedupe_key = :'c1';
set local role service_role;
select public.claim_background_jobs('organize_cook', 10);
reset role;
select id as job1 from public.background_jobs where dedupe_key = :'c1' \gset
set local role service_role;
select is(public.organize_cook_context(:'job1') #>> '{cook,occasion}', '颱風天', 'organize_cook_context 帶 occasion');
reset role;

select * from finish();
rollback;
