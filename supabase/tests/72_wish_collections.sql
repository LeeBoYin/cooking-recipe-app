-- 2-36 想做的清單：只有本人讀寫；清單與想做要同一個人；同名、刪除與復原；add_wish 的 p_collection_ids；封面與數量
begin;
select plan(35);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as c1 \gset
select private.uuid_v7() as c2 \gset
select private.uuid_v7() as c_bob \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w4 \gset
select private.uuid_v7() as w5 \gset
select private.uuid_v7() as w_bob \gset
select private.uuid_v7() as w_new \gset

insert into public.wishes (id, user_id, title, created_at) values
  (:'w1', :'alice', '麻婆豆腐', now() - interval '5 days'),
  (:'w2', :'alice', '三杯雞', now() - interval '4 days'),
  (:'w3', :'alice', '滷肉飯', now() - interval '3 days'),
  (:'w4', :'alice', '蘿蔔糕', now() - interval '2 days'),
  (:'w5', :'alice', '佛跳牆', now() - interval '1 days'),
  (:'w_bob', :'bob', '紅燒肉', now());

-- 建立
select tests.login_as(:'alice');
select is((public.create_wish_collection(:'c1', '  過年要做  ')).name, '過年要做', '建立時去掉前後空白');
select is((public.create_wish_collection(:'c1', '過年要做')).id, :'c1'::uuid, '重送同一個 ID 直接回傳');
select throws_ok(format($$select public.create_wish_collection('%s', ' 過年要做')$$, :'c2'), '23505', 'collection_name_taken', '同名不能建');
select throws_ok(format($$select public.create_wish_collection('%s', '   ')$$, :'c2'), '22023', null, '空的名稱不行');
select throws_ok(format($$select public.create_wish_collection('%s', repeat('字', 21))$$, :'c2'), '22001', null, '超過 20 字不行');
select lives_ok(format($$select public.create_wish_collection('%s', '帶便當')$$, :'c2'), '第二個清單');
select throws_ok(format($$insert into public.wish_collections (id, user_id, name) values (private.uuid_v7(), '%s', '直接寫')$$, :'alice'), '42501', null, '不能直接寫資料表');
select tests.logout();

select tests.login_as(:'bob');
select lives_ok(format($$select public.create_wish_collection('%s', '過年要做')$$, :'c_bob'), '別人可以用一樣的名字');
select throws_ok(format($$select public.create_wish_collection('%s', '搶 ID')$$, :'c1'), '23505', 'wish_collection_id_taken', '不能用別人的 ID');
select is((select count(*)::int from public.wish_collections), 1, '只讀得到自己的清單');
select throws_ok(format($$select public.rename_wish_collection('%s', '改掉')$$, :'c1'), 'P0002', 'collection_not_found', '不能改別人的清單');
select throws_ok(format($$select public.delete_wish_collection('%s')$$, :'c1'), 'P0002', 'collection_not_found', '不能刪別人的清單');
select throws_ok(format($$select * from public.update_wish_collection_items('%s', array['%s']::uuid[])$$, :'c1', :'w_bob'), 'P0002', 'collection_not_found', '不能加進別人的清單');
select throws_ok(format($$select * from public.update_wish_collection_items('%s', array['%s']::uuid[])$$, :'c_bob', :'w1'), 'P0002', 'wish_not_found', '不能把別人的想做加進自己的清單');
select tests.logout();

-- 加進與拿掉
select tests.login_as(:'alice');
select row_eq(format($$select * from public.update_wish_collection_items('%s', array['%s','%s','%s','%s','%s']::uuid[])$$, :'c1', :'w1', :'w2', :'w3', :'w4', :'w5'), row(5, 0), '加進 5 則');
select row_eq(format($$select * from public.update_wish_collection_items('%s', array['%s']::uuid[])$$, :'c1', :'w1'), row(0, 0), '已經在的再加算成功');
select row_eq(format($$select * from public.update_wish_collection_items('%s', '{}', array['%s']::uuid[])$$, :'c1', :'w5'), row(0, 1), '拿掉一則');
select row_eq(format($$select * from public.update_wish_collection_items('%s', '{}', array['%s']::uuid[])$$, :'c1', :'w5'), row(0, 0), '不在的再拿掉算成功');
select throws_ok(format($$select * from public.update_wish_collection_items('%s', array['%s','%s']::uuid[])$$, :'c2', :'w1', :'w_bob'), 'P0002', 'wish_not_found', '有一則不是自己的就整批不做');
select is((select count(*)::int from public.wish_collection_items where collection_id = :'c2'), 0, '整批不做');
select throws_ok(format($$select * from public.update_wish_collection_items('%s', (select array_agg(private.uuid_v7()) from generate_series(1, 201)))$$, :'c2'), '22023', null, '一次最多 200 則');
select is((select count(*)::int from public.wish_collection_items), 4, '讀得到自己清單裡的想做');
select tests.logout();

-- 清單與想做不同人：觸發器擋（模擬函式以外的寫法）
select throws_ok(format($$insert into public.wish_collection_items (collection_id, wish_id, user_id) values ('%s', '%s', '%s')$$, :'c1', :'w_bob', :'alice'), '23514', 'wish_collection_owner_mismatch', '清單與想做要同一個人');

-- 封面與數量
update public.wishes set done_at = now() where id = :'w2';
update public.wishes set deleted_at = now() where id = :'w4';
-- 同一個交易裡 now() 都一樣，明確給建立時間（set_timestamps 會保留原本的 created_at，先關掉；整個測試最後 rollback）
alter table public.wish_collections disable trigger set_timestamps;
update public.wish_collections set created_at = now() - interval '2 hours' where id = :'c1';
update public.wish_collections set created_at = now() - interval '1 hour' where id = :'c2';
alter table public.wish_collections enable trigger set_timestamps;
-- w1 最早收進來、最晚加進清單
update public.wish_collection_items set created_at = now() - interval '10 minutes' where collection_id = :'c1' and wish_id <> :'w1';
select tests.login_as(:'alice');
select results_eq(
  $$select name, open_count, done_count, cardinality(cover_wish_ids) from public.my_wish_collections()$$,
  $$values ('過年要做'::text, 2, 1, 3), ('帶便當'::text, 0, 0, 0)$$,
  '最近有加入的清單在前；刪除的想做不算；做過了含只標記的'
);
select is((select cover_wish_ids from public.my_wish_collections() where id = :'c1'), array[:'w1', :'w3', :'w2']::uuid[], '封面照加入清單的時間（新的在前）、不含刪除的');
select tests.logout();
update public.wish_collection_items set created_at = now() - interval '3 hours' where collection_id = :'c1';
select tests.login_as(:'alice');
select results_eq(
  $$select name from public.my_wish_collections()$$,
  $$values ('帶便當'::text), ('過年要做'::text)$$,
  '加入的時間比別的清單建立時間早時，排在後面'
);
select tests.logout();
select tests.login_as(:'bob');
select is((select count(*)::int from public.my_wish_collections()), 1, '別人只拿到自己的清單');
select tests.logout();

-- add_wish 一起放進清單
select tests.login_as(:'alice');
select throws_ok(format($$select public.add_wish(p_id => '%s', p_title => '炒米粉', p_collection_ids => array['%s']::uuid[])$$, :'w_new', :'c_bob'), 'P0002', 'collection_not_found', '不能放進別人的清單');
select is((select count(*)::int from public.wishes where id = :'w_new'), 0, '整筆不存');
select lives_ok(format($$select public.add_wish(p_id => '%s', p_title => '炒米粉', p_collection_ids => array['%s', '%s']::uuid[])$$, :'w_new', :'c1', :'c2'), '新增時一起放進兩個清單');
select is((select count(*)::int from public.wish_collection_items where wish_id = :'w_new'), 2, '兩個清單都有');

-- 刪除與復原
select lives_ok(format($$select public.delete_wish_collection('%s')$$, :'c2'), '刪除清單');
select is((select count(*)::int from public.wishes where id = :'w_new' and deleted_at is null), 1, '裡面的想做不受影響');
select lives_ok(format($$select public.create_wish_collection(private.uuid_v7(), '帶便當')$$), '刪除後可以再建同名的');
select throws_ok(format($$select public.restore_wish_collection('%s')$$, :'c2'), '23505', 'collection_name_taken', '已經有同名的就不能復原');
select tests.logout();

select * from finish();
rollback;
