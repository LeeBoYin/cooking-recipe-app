-- 2-33 想做清單的「也想做」「做過」：wish_list_social
-- a 的想做 W1（有網址、沒分享）；朋友 b 同網址已分享；朋友 c 同網址沒分享；朋友 d 的紀錄參考同網址；a 的想做 W9 已刪除
begin;
select plan(8);

select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
select tests.create_user('c@zhusha.test') as c \gset
select tests.create_user('d@zhusha.test') as d \gset
select private.uuid_v7() as an1 \gset
select private.uuid_v7() as w1 \gset
select private.uuid_v7() as w2 \gset
select private.uuid_v7() as w3 \gset
select private.uuid_v7() as w9 \gset
select private.uuid_v7() as vd \gset
select private.uuid_v7() as cd \gset

insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(:'a'::uuid, x), greatest(:'a'::uuid, x), 'accepted', :'a', 'invite', now()
from (values (:'b'::uuid), (:'c'::uuid), (:'d'::uuid)) v(x);

insert into public.ancestors (id, key, url, kind, domain, fetch_status) values
  (:'an1', 'web:example.com/cwm', 'https://example.com/cwm', 'article', 'example.com', 'ok');

insert into public.wishes (id, user_id, title, note, ancestor_id, shared_to_feed, deleted_at) values
  (:'w1', :'a', '茶碗蒸', 'A的私人備註', :'an1', false, null),
  (:'w2', :'b', '茶碗蒸', 'B的私人備註', :'an1', true, null),
  (:'w3', :'c', '茶碗蒸', null, :'an1', false, null),
  (:'w9', :'a', '茶碗蒸', null, :'an1', false, now());

insert into public.versions (id, user_id, venue_user_id) values (:'vd', :'d', :'d');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'cd', :'d', :'vd', 'D的茶碗蒸', '2026-11-20', 'published', 'friends', now());
insert into public.cook_sources (cook_id, kind, ancestor_id) values (:'cd', 'ancestor', :'an1');

select tests.login_as(:'a');
select is((select also_count from public.wish_list_social(array[:'w1'::uuid])), 1, '也想做：只算已分享的朋友（c 沒分享不算）');
select is((select cooked_count from public.wish_list_social(array[:'w1'::uuid])), 1, '做過：看得到的紀錄參考了同一個網址');
select is((select also_user_ids from public.wish_list_social(array[:'w1'::uuid])), array[:'b'::uuid], '頭像用的 ID 是 b');
select is((select count(*)::int from public.wish_list_social(array[:'w9'::uuid])), 0, '已刪除的想做不回傳');
select is((select count(*)::int from public.wish_list_social(array[:'w1'::uuid, :'w2'::uuid])), 1, '別人的想做略過，只回自己的');

select tests.login_as(:'b');
select is((select count(*)::int from public.wish_list_social(array[:'w1'::uuid])), 0, '不能查別人的想做');

select tests.login_as(:'a');
select throws_ok(
  format('select * from public.wish_list_social(array(select private.uuid_v7() from generate_series(1, 201)))'),
  '22023', null, '一次最多 200 則'
);

reset role;
select is(has_function_privilege('anon', 'public.wish_list_social(uuid[])', 'execute'), false, '沒登入不能呼叫');

select * from finish();
rollback;
