-- 時節卡的資料與可見範圍（2-118；02 G〈時節卡〉、05〈可見範圍〉）
-- V 看的人；F 是 V 的好友；S 誰都不認識；N 的加入時間會換
begin;
select plan(50);

select tests.create_user('v@zhusha.test') as v \gset
select tests.create_user('f@zhusha.test') as f \gset
select tests.create_user('s@zhusha.test') as s \gset
-- 這三個人早就加入了：每一張時節卡都在動態裡（加入時間平常改不了，先停用觸發器）
alter table public.user_profiles disable trigger set_timestamps;
update public.user_profiles set created_at = now() - interval '1 year' where user_id in (:'v', :'f', :'s');
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'v'::uuid, :'f'::uuid)) t(x, y);

-- 一張已發佈（2027 年 2 月）、一張草稿（3 月）、前一個月也發佈過
delete from public.posts where kind = 'seasonal';
delete from public.seasonal_cards;
select private.uuid_v7() as card \gset
select private.uuid_v7() as prev \gset
select private.uuid_v7() as draft \gset
insert into public.seasonal_cards (id, year, month, status, source, title, body, published_at) values
  (:'prev', 2027, 1, 'published', 'template', '一月的時節', '小寒、大寒都在這個月。', now() - interval '31 days'),
  (:'card', 2027, 2, 'published', 'ai', '年快到了', '立春過後就是年。', now() - interval '1 hour'),
  (:'draft', 2027, 3, 'draft', 'ai', '還沒發佈', '驚蟄、春分。', null);
insert into public.posts (id, kind, visibility, published_at)
  select id, 'seasonal', 'friends', published_at from public.seasonal_cards where status = 'published';

-- 資料的限制 ----------------------------------------------------------------
select throws_ok($$ insert into public.seasonal_cards (year, month, source, title, body) values (2027, 2, 'ai', 'x', 'y') $$, '23505', null, '一個月只有一張');
select throws_ok($$ insert into public.seasonal_cards (year, month, source, title, body) values (2027, 4, 'ai', repeat('字', 21), 'y') $$, '23514', null, '標題最多 20 字');
select throws_ok($$ insert into public.seasonal_cards (year, month, source, title, body) values (2027, 4, 'ai', 'x', repeat('字', 201)) $$, '23514', null, '短文最多 200 字');
select throws_ok($$ update public.seasonal_cards set status = 'published' where month = 3 $$, '23514', null, '已發佈一定有發佈時間');
select throws_ok(format($$ insert into public.posts (id, kind, author_id, visibility, published_at) values (private.uuid_v7(), 'seasonal', %L, 'friends', now()) $$, :'v'), '23514', null, '時節卡的動態沒有作者');

-- 看得到時節卡：所有啟用中的人 ----------------------------------------------
select tests.login_as(:'s');
select is((select array_agg(month order by month) from public.seasonal_cards), array[1, 2]::smallint[], '誰都讀得到已發佈的；草稿讀不到');
select is((select count(*)::int from public.posts where kind = 'seasonal'), 2, '沒有朋友的人也看得到時節卡的動態');
select throws_ok($$ insert into public.seasonal_cards (year, month, source, title, body) values (2027, 5, 'ai', 'x', 'y') $$, '42501', null, 'App 不能新增時節卡');
select throws_ok($$ update public.seasonal_cards set title = 'x' $$, '42501', null, 'App 不能改時節卡');
select is((select f.seasonal from public.feed_page() f where f.post_id = :'card'),
  '{"year": 2027, "month": 2, "title": "年快到了", "body": "立春過後就是年。"}'::jsonb, '動態帶年月、標題、短文');
select is((select array_agg(f.kind) from public.feed_page() f), array['seasonal', 'seasonal'], '沒有朋友的人，動態裡是加入以來的每一張');
select ok(not private.can_view_post(:'s', :'draft'), '草稿沒有動態');
select tests.logout();

-- 動態從加入的那個月（台灣時間）開始放；內頁與所有月份照樣看得到以前的 ----------
-- 發佈時間先換成固定的，邊界才不會跟著今天的日期跑
select tests.create_user('n@zhusha.test') as n \gset
update public.posts set published_at = '2026-01-01 08:00+08' where id = :'prev';
update public.posts set published_at = '2026-02-01 08:00+08' where id = :'card';

update public.user_profiles set created_at = '2026-01-31 23:59+08' where user_id = :'n';
select tests.login_as(:'n');
select results_eq($$ select post_id from public.feed_page() $$, format($$ values (%L::uuid), (%L) $$, :'card', :'prev'),
  '前一個月最後一天加入：那個月的與之後的都有');
select tests.logout();

update public.user_profiles set created_at = '2026-02-01 00:00+08' where user_id = :'n';
select tests.login_as(:'n');
select results_eq($$ select post_id from public.feed_page() $$, format($$ values (%L::uuid) $$, :'card'),
  '1 號零點加入（發佈之前，UTC 還是上個月）：只有那個月的');
select tests.logout();

update public.user_profiles set created_at = '2026-02-28 23:59+08' where user_id = :'n';
select tests.login_as(:'n');
select results_eq($$ select post_id from public.feed_page() $$, format($$ values (%L::uuid) $$, :'card'),
  '發佈之後才加入：有這個月的，沒有加入之前的月份');
select is((select count(*)::int from public.seasonal_card_page(2027, 1)), 1, '加入之前的月份，內頁看得到');
select ok((select has_prev from public.seasonal_card_page(2027, 2)), '內頁可以往前翻到加入之前的月份');
select is((select count(*)::int from public.seasonal_card_months()), 2, '所有月份包括加入之前的');
select tests.logout();
select ok(private.can_view_post(:'n', :'prev'), '沒放進動態的，權限上照樣看得到');

update public.user_profiles set created_at = '2026-03-01 00:00+08' where user_id = :'n';
select tests.login_as(:'n');
select is((select count(*)::int from public.feed_page()), 0, '加入的那個月還沒發佈：動態裡沒有時節卡');
select tests.logout();
update public.posts p set published_at = c.published_at from public.seasonal_cards c where c.id = p.id;

update public.user_profiles set status = 'suspended' where user_id = :'n';
select ok(not private.can_view_post(:'n', :'card'), '停用的人看不到');
select ok(not private.can_view_post(null, :'card'), '沒登入看不到');

-- 照發佈時間排進動態：比時節卡新的紀錄在前面、舊的在後面 ----------------------
select private.uuid_v7() as ver \gset
select private.uuid_v7() as newer \gset
select private.uuid_v7() as older \gset
insert into public.versions (id, user_id, venue_user_id) values (:'ver', :'f', :'f');
insert into public.cooks (id, user_id, version_id, title, cooked_on, status, visibility, published_at) values
  (:'older', :'f', :'ver', '舊的', current_date, 'published', 'friends', now() - interval '2 days'),
  (:'newer', :'f', :'ver', '新的', current_date, 'published', 'friends', now() - interval '1 minute');
select tests.login_as(:'v');
select results_eq($$ select post_id from public.feed_page() $$,
  format($$ values (%L::uuid), (%L), (%L), (%L) $$, :'newer', :'card', :'older', :'prev'), '照發佈時間排');
select results_eq(format($$ select post_id from public.feed_page((select published_at from public.posts where id = %L), %L) $$, :'card', :'card'),
  format($$ values (%L::uuid), (%L) $$, :'older', :'prev'), '用時節卡當游標接著讀');
select tests.logout();
update public.user_settings set feed_order = 'related' where user_id = :'v';
select tests.login_as(:'v');
select is((select count(*)::int from public.feed_page()), 4, '「跟我有關的先」也有時節卡');
select tests.logout();

-- 新動態紅點、近況卡片不算時節卡 --------------------------------------------
update public.posts set published_at = now() where id = :'card';
update public.seasonal_cards set published_at = now() where id = :'card';
select tests.login_as(:'v');
select public.mark_feed_seen();
select tests.logout();
update public.user_settings set feed_seen_at = now() - interval '30 seconds' where user_id = :'v';
select tests.login_as(:'v');
select is((select has_new from public.feed_status()), false, '只有新的時節卡，紅點不亮');
select is((select latest_post_id from public.feed_status()), :'newer'::uuid, '「有新的分享」也不算它');
select public.mark_feed_seen(:'card');
select tests.logout();
select ok((select feed_seen_at < now() from public.user_settings where user_id = :'v'), '看到時節卡不推進看到的位置');
select is(private.feed_recap_data(:'s', now() - interval '60 days'), null, '近況卡片不算時節卡');

-- 只用來看：不能留言、按反應 ----------------------------------------------
select tests.login_as(:'v');
select throws_ok(format($$ select public.add_comment(private.uuid_v7(), %L, '想煮湯圓') $$, :'card'), '23514', 'post_not_interactive', '不能留言');
select throws_ok(format($$ select public.toggle_reaction(%L, 'yummy') $$, :'card'), '23514', 'post_not_interactive', '不能按反應');
select lives_ok(format($$ select public.add_comment(private.uuid_v7(), %L, '好香') $$, :'newer'), '一般動態照常留言');
select ok(public.toggle_reaction(:'newer', 'yummy'), '一般動態照常按反應');
select is((select count(*)::int from public.post_card(:'card')), 0, '單一動態頁沒有時節卡（從內頁看）');
select tests.logout();
select is((select count(*)::int from public.comments where post_id = :'card') + (select count(*)::int from public.reactions where post_id = :'card'), 0, '什麼都沒寫進去');
select is((select count(*)::int from public.notifications where post_id = :'card'), 0, '也沒有通知');

-- 內頁：節日落在哪天、連假 ---------------------------------------------------
insert into public.dict_calendar (id, data) values (true, '{
  "schemaVersion": 1,
  "seasons": [{"key": "spring", "months": [3]}, {"key": "summer", "months": [6]}, {"key": "autumn", "months": [9]}, {"key": "winter", "months": [1, 2]}],
  "holidays": [
    {"id": "lichun", "name": "立春", "date": {"type": "solar_term", "term": "立春"}, "summary": "春天", "dishIds": []},
    {"id": "new-years-eve", "name": "除夕", "date": {"type": "lunar", "month": 1, "day": 1, "offsetDays": -1}, "summary": "圍爐", "dishIds": []},
    {"id": "lunar-new-year", "name": "春節", "date": {"type": "lunar", "month": 1, "day": 1}, "summary": "拜年", "dishIds": []},
    {"id": "fixed", "name": "固定", "date": {"type": "fixed", "month": 2, "day": 14}, "summary": "固定的日子", "dishIds": []},
    {"id": "nth", "name": "第二個星期日", "date": {"type": "nth_weekday", "month": 2, "weekday": 0, "n": 2}, "summary": "星期日", "dishIds": []}
  ],
  "items": [{"name": "芥菜", "group": "vegetable", "months": [2], "note": "這時候最甜"}]
}') on conflict (id) do update set data = excluded.data;
-- 2027-02-06 是正月初一；放假 1/30–2/2（跨月）、2/5–2/10；一般週末 2/20–2/21。閏正月初一放在 2/25
delete from public.calendar_days;
insert into public.calendar_days (date, solar_term, solar_term_at, lunar_month, lunar_day, lunar_leap, day_off, note)
select d::date,
  case when d::date = '2027-02-04' then '立春' end, case when d::date = '2027-02-04' then '09:46' end,
  case when d::date >= '2027-02-06' then 1 else 12 end,
  case when d::date = '2027-02-06' then 1 when d::date = '2027-02-25' then 1 else 20 end,
  d::date = '2027-02-25',
  d::date between '2027-01-30' and '2027-02-02' or d::date between '2027-02-05' and '2027-02-10' or d::date between '2027-02-20' and '2027-02-21',
  case when d::date = '2027-02-05' then '農曆除夕' when d::date between '2027-02-06' and '2027-02-08' then '春節' when d::date in ('2027-02-09', '2027-02-10') then '補假' end
from generate_series('2027-01-01'::timestamp, '2027-03-31', interval '1 day') d;

select tests.login_as(:'v');
select is((select count(*)::int from public.seasonal_card_page(2027, 3)), 0, '還沒發佈的月份回零列');
select is((select count(*)::int from public.seasonal_card_page(2027, 13)), 0, '沒有的月份回零列');
select results_eq($$ select post_id, year, month, title, has_prev, has_next from public.seasonal_card_page(2027, 2) $$,
  format($$ values (%L::uuid, 2027, 2, '年快到了', true, false) $$, :'card'), '那個月的時節卡；上個月有、下個月還是草稿');
select is((select jsonb_array_length(days) from public.seasonal_card_page(2027, 2)), 28, '那個月每一天');
select is((select jsonb_agg(h ->> 'id' || ' ' || (h ->> 'date')) from public.seasonal_card_page(2027, 2) p, jsonb_array_elements(p.holidays) h),
  '["lichun 2027-02-04", "new-years-eve 2027-02-05", "lunar-new-year 2027-02-06", "fixed 2027-02-14", "nth 2027-02-14"]'::jsonb,
  '節日落在哪天：節氣、農曆（閏月不算）、往前一天的除夕、固定日期、第幾個星期幾');
select is((select holidays #>> '{0,solar_term_at}' from public.seasonal_card_page(2027, 2)), '09:46', '交節的時刻');
select is((select long_weekends from public.seasonal_card_page(2027, 2)),
  '[{"start": "2027-01-30", "end": "2027-02-02", "notes": []}, {"start": "2027-02-05", "end": "2027-02-10", "notes": ["農曆除夕", "春節", "補假"]}]'::jsonb,
  '連假：3 天以上，跨月的也算；一般週末不算');
select results_eq($$ select id, year, month from public.seasonal_card_months() $$,
  format($$ values (%L::uuid, 2027, 2), (%L, 2027, 1) $$, :'card', :'prev'), '所有月份：只有已發佈的，新的在前');
select tests.logout();

-- 除夕落在前一個月：正月初一是 3/1 時，2 月的內頁要有除夕 2/28
update public.calendar_days set lunar_month = 1, lunar_day = 1, lunar_leap = false where date = '2027-03-01';
update public.calendar_days set lunar_day = 20 where date = '2027-02-06';
select is((select string_agg(holiday_id, ',') from private.calendar_holidays('2027-02-01', '2027-02-28') where holiday_id in ('new-years-eve', 'lunar-new-year')),
  'new-years-eve', '除夕在月底、初一在下個月');

-- 權限與資料一致性 -----------------------------------------------------------
select is((private.data_invariants() ->> 'seasonal_post_mismatch')::int, 0, '發佈的都有動態');
delete from public.posts where id = :'prev';
select is((private.data_invariants() ->> 'seasonal_post_mismatch')::int, 1, '發佈了沒有動態：對不上');
select ok(not has_function_privilege('authenticated', 'private.calendar_holidays(date, date)', 'execute'), 'App 不能直接問節日的日期');
select ok(not has_function_privilege('anon', 'public.seasonal_card_page(integer, integer)', 'execute'), '沒登入不能讀內頁');
select tests.login_as(:'n');
select throws_ok($$ select * from public.seasonal_card_months() $$, '42501', 'forbidden', '停用的人不能讀');
select tests.logout();

select * from finish();
rollback;
