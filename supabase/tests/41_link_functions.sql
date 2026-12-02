-- 1-09 參考連結：rate_check、find_ancestor、upsert_ancestor 只給 service_role；速率與祖先的行為
begin;
select plan(35);

select tests.create_user('alice@zhusha.test') as alice \gset
select tests.create_user('bob@zhusha.test') as bob \gset
select private.uuid_v7() as va \gset
select private.uuid_v7() as ca \gset

---------------------------------------------------------------------------
-- 權限：登入的使用者與匿名都不能呼叫
---------------------------------------------------------------------------
select tests.login_as(:'alice');
select throws_ok($$select public.rate_check(auth.uid(), 'link', 20, 120)$$, '42501', null, '使用者不能呼叫 rate_check');
select throws_ok($$select public.find_ancestor('web:example.com')$$, '42501', null, '使用者不能呼叫 find_ancestor');
select throws_ok($$select public.upsert_ancestor('web:example.com', 'https://example.com', 'link', null, null, null, 'example.com', false, 'failed')$$,
  '42501', null, '使用者不能呼叫 upsert_ancestor');
select tests.logout();
set local role anon;
select throws_ok($$select public.rate_check(gen_random_uuid(), 'link', 20, 120)$$, '42501', null, '匿名不能呼叫 rate_check');
select throws_ok($$select public.upsert_ancestor('web:example.com', 'https://example.com', 'link', null, null, null, 'example.com', false, 'failed')$$,
  '42501', null, '匿名不能呼叫 upsert_ancestor');
reset role;

select ok(has_function_privilege('service_role', 'public.rate_check(uuid, text, integer, integer, timestamptz)', 'execute'), 'service_role 能執行 rate_check');
select ok(has_function_privilege('service_role', 'public.upsert_ancestor(text, text, text, text, text, text, text, boolean, text)', 'execute'), 'service_role 能執行 upsert_ancestor');
select ok(has_function_privilege('service_role', 'public.find_ancestor(text)', 'execute'), 'service_role 能執行 find_ancestor');

---------------------------------------------------------------------------
-- rate_check：每分鐘、每小時上限，各人各自算，被擋的不增加計數
---------------------------------------------------------------------------
set local role service_role;
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:00:10+00'), true, '第 1 次放行');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:00:20+00'), true, '第 2 次放行');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:00:30+00'), true, '第 3 次放行');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:00:40+00'), false, '同一分鐘第 4 次被擋');
select is(public.rate_check(:'bob', 'link', 3, 5, '2026-12-02 10:00:40+00'), true, '別人不受影響');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:01:05+00'), true, '下一分鐘又能用（小時的第 4 次）');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:01:10+00'), true, '小時的第 5 次');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 10:02:10+00'), false, '同一小時第 6 次被擋');
select is(public.rate_check(:'alice', 'link', 3, 5, '2026-12-02 11:02:10+00'), true, '下一小時重新算');
reset role;
select is((select count from public.ai_rate_counters where user_id = :'alice' and bucket = 'link_hour' and window_start = '2026-12-02 10:00+00'), 5,
  '被擋的請求不增加小時計數');
select is((select count from public.ai_rate_counters where user_id = :'alice' and bucket = 'link_minute' and window_start = '2026-12-02 10:00+00'), 3,
  '被擋的請求不增加分鐘計數');
select is((select blocked from public.ai_rate_counters where user_id = :'alice' and bucket = 'link_hour' and window_start = '2026-12-02 10:00+00'), 2,
  '被擋次數記在小時那一列');

-- 分鐘被擋時，小時的計數要還回去
set local role service_role;
select public.rate_check(:'bob', 'link', 1, 10, '2026-12-02 12:00:10+00');
select is(public.rate_check(:'bob', 'link', 1, 10, '2026-12-02 12:00:20+00'), false, '分鐘滿了被擋');
reset role;
select is((select count from public.ai_rate_counters where user_id = :'bob' and bucket = 'link_hour' and window_start = '2026-12-02 12:00+00'), 1,
  '分鐘被擋時小時的計數還回去');
select is((select count(*)::int from public.ai_rate_counters where bucket in ('minute', 'hour')), 0, '不碰 AI 的計數');

set local role service_role;
select throws_ok(format($$select public.rate_check(%L, 'link', 20, 120)$$, gen_random_uuid()), '42501', 'inactive_user', '不存在的帳號不能用');
select throws_ok(format($$select public.rate_check(%L, 'nope', 20, 120)$$, :'bob'), '22023', null, '不認得的 scope');
select throws_ok($$select public.rate_check(gen_random_uuid(), 'nope', 20, 120)$$, '22023', null, '不認得的 scope');
select throws_ok($$select public.rate_check(gen_random_uuid(), 'link', 0, 120)$$, '22023', null, '上限要大於 0');
reset role;

---------------------------------------------------------------------------
-- upsert_ancestor：同一個鍵值只有一筆；抓失敗不蓋掉好的
---------------------------------------------------------------------------
set local role service_role;
select is((public.upsert_ancestor('youtube:dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'video', ' 紅燒肉 ', 'https://i.ytimg.com/vi/x/hq.jpg', 'YouTube', 'youtube.com', true, 'ok')).title,
  '紅燒肉', '新增祖先（標題去掉前後空白）');
select is((public.find_ancestor('youtube:dQw4w9WgXcQ')).embeddable, true, 'find_ancestor 找得到');
select is(public.find_ancestor('youtube:nope'), null, '沒有就回空');
select is((public.upsert_ancestor('youtube:dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'video', '紅燒肉 v2', null, 'YouTube', 'youtube.com', true, 'partial')).title,
  '紅燒肉 v2', '再抓一次就更新');
select is((public.upsert_ancestor('youtube:dQw4w9WgXcQ', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'link', null, null, null, 'youtube.com', false, 'failed')).title,
  '紅燒肉 v2', '這次抓失敗不蓋掉舊的卡片');
reset role;
select is((select count(*)::int from public.ancestors where key = 'youtube:dQw4w9WgXcQ'), 1, '同一個鍵值只有一筆');
set local role service_role;
select is((public.upsert_ancestor('web:example.com/a', 'https://example.com/a', 'link', null, null, null, 'example.com', false, 'failed')).fetch_status, 'failed', '抓不到時存只有網域與連結的卡片');
select is((public.upsert_ancestor('web:example.com/a', 'https://example.com/a', 'article', '好吃', null, '愛料理', 'example.com', false, 'ok')).title, '好吃', '失敗的紀錄之後抓到就補上');
reset role;

select * from finish();
rollback;
