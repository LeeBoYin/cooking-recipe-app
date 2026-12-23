-- 時節卡每月的草稿、發佈與推播（2-119；03〈寫每月的時節卡〉、16 第五、九節）
-- M 系統管理員；V 一般人；O 關掉時節卡推播的人；X 停用的人
begin;
select plan(60);

select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('v@zhusha.test') as v \gset
select tests.create_user('o@zhusha.test') as o \gset
select tests.create_user('x@zhusha.test') as x \gset
update public.user_profiles set role = 'user' where role = 'system_admin';
update public.user_profiles set role = 'system_admin' where user_id = :'m';

delete from public.posts where kind = 'seasonal';
delete from public.seasonal_cards;
delete from public.background_jobs where kind = 'seasonal_draft';

-- 自己的一份小字典與日曆，不靠匯入的內容（格式檢查要每個月都有食材，這裡先拿掉）
alter table public.dict_calendar drop constraint dict_calendar_data_check;
insert into public.dishes (id, origin, name, match_terms) values ('test-porridge', 'dictionary', '測試臘八粥', array['測試臘八粥']);
delete from public.dict_calendar;
insert into public.dict_calendar (data) values ('{
  "schemaVersion": 1, "seasons": [],
  "greetings": ["1 月好。", "2 月好。", "3 月好。", "4 月好。", "5 月好。", "6 月好。", "7 月好。", "8 月好。", "9 月好。", "10 月好。", "11 月好。", "12 月好。"],
  "holidays": [
    {"id": "xiaohan", "name": "小寒", "date": {"type": "solar_term", "term": "小寒"}, "summary": "冷。", "dishIds": []},
    {"id": "laba", "name": "臘八", "date": {"type": "lunar", "month": 12, "day": 8}, "summary": "煮粥。", "dishIds": ["test-porridge", "no-such-dish"]},
    {"id": "dahan", "name": "大寒", "date": {"type": "solar_term", "term": "大寒"}, "summary": "更冷。", "dishIds": []},
    {"id": "lichun", "name": "立春", "date": {"type": "solar_term", "term": "立春"}, "summary": "春天。", "dishIds": []}
  ],
  "items": [
    {"name": "芥菜", "group": "vegetable", "months": [1, 2], "origin": "雲林", "note": "會回甘。"},
    {"name": "茼蒿", "group": "vegetable", "months": [1]},
    {"name": "菠菜", "group": "vegetable", "months": [1]},
    {"name": "青蒜", "group": "vegetable", "months": [1]},
    {"name": "蜜棗", "group": "fruit", "months": [1]},
    {"name": "土魠魚", "group": "seafood", "months": [1]},
    {"name": "文旦", "group": "fruit", "months": [9]}
  ]}');
delete from public.calendar_days;
insert into public.calendar_days (date, solar_term, solar_term_at, lunar_month, lunar_day, lunar_leap, day_off, note)
select d::date,
  case d::date when '2027-01-05' then '小寒' when '2027-01-20' then '大寒' when '2027-02-04' then '立春' end,
  case when d::date in ('2027-01-05', '2027-01-20', '2027-02-04') then '10:10' end,
  case when d::date = '2027-01-15' then 12 else 11 end, 8, false,
  d::date between '2027-01-01' and '2027-01-03', case when d::date = '2027-01-01' then '元旦' end
from generate_series('2027-01-01'::timestamp, '2027-02-28', interval '1 day') d;
update public.calendar_days set lunar_day = 9 where date <> '2027-01-15';

-- 排任務 --------------------------------------------------------------------
select private.enqueue_seasonal_draft('2026-12-25 01:00+00');
select private.enqueue_seasonal_draft('2026-12-25 01:00+00');
select is((select array_agg(payload) from public.background_jobs where kind = 'seasonal_draft'),
  array['{"year": 2027, "month": 1}'::jsonb], '排下個月的一張（跨年），重複排只有一個');
select private.enqueue_seasonal_draft('2027-01-31 17:00+00');
select ok(exists (select 1 from public.background_jobs where kind = 'seasonal_draft' and dedupe_key = '2027-03'), '月份照台灣時間算');
delete from public.background_jobs where kind = 'seasonal_draft' and dedupe_key = '2027-03';
select is((select schedule from cron.job where jobname = 'seasonal-draft'), '0 1 25 * *', '草稿：每月 25 日台灣 9:00');
select is((select schedule from cron.job where jobname = 'seasonal-publish'), '0 0 1 * *', '發佈：每月 1 日台灣 8:00');

-- 送給 AI 的事實 --------------------------------------------------------------
select id as job from public.background_jobs where kind = 'seasonal_draft' \gset
select throws_ok(format($$ select public.seasonal_draft_context(%L) $$, :'job'), 'P0002', null, '還沒領的任務不能讀');
select public.claim_background_jobs('seasonal_draft', 1);
insert into public.seasonal_cards (year, month, status, source, title, body, published_at) values
  (2026, 11, 'published', 'ai', '再上一張', '…', now()), (2026, 12, 'published', 'ai', '上一張', '上一張的短文', now());
select public.seasonal_draft_context(:'job') as ctx \gset
select is(:'ctx'::jsonb ->> 'exists', 'false', '還沒有這張');
select is((:'ctx'::jsonb ->> 'year') || '-' || (:'ctx'::jsonb ->> 'month'), '2027-1', '哪個月');
select is(:'ctx'::jsonb -> 'holidays', '[
  {"name": "小寒", "date": "2027-01-05", "summary": "冷。", "dishes": []},
  {"name": "臘八", "date": "2027-01-15", "summary": "煮粥。", "dishes": ["測試臘八粥"]},
  {"name": "大寒", "date": "2027-01-20", "summary": "更冷。", "dishes": []}]'::jsonb, '節氣與節日：日期、說明、應景菜名（字典沒有的略過）');
select is(:'ctx'::jsonb -> 'long_weekends', '[{"start": "2027-01-01", "end": "2027-01-03", "notes": ["元旦"]}]'::jsonb, '連假');
select is((select string_agg(i ->> 'name', '、') from jsonb_array_elements(:'ctx'::jsonb -> 'items') i), '芥菜、茼蒿、菠菜、青蒜、蜜棗、土魠魚', '只有這個月的當季食材');
select is(:'ctx'::jsonb #> '{items,0}', '{"name": "芥菜", "group": "vegetable", "origin": "雲林", "note": "會回甘。"}'::jsonb, '食材帶產地與說明');
select is(:'ctx'::jsonb ->> 'greeting', '1 月好。', '帶那個月的問候語');
select is(:'ctx'::jsonb -> 'previous', '{"title": "上一張", "body": "上一張的短文"}'::jsonb, '最近的上一張');
select ok(:'ctx'::jsonb -> 'known_terms' @> '["文旦", "立春", "測試臘八粥"]'::jsonb, '程式檢查用的詞：別的月份的食材與節氣、菜名都在');
select ok(not exists (select 1 from jsonb_array_elements_text(:'ctx'::jsonb -> 'known_terms') t where char_length(t) < 2), '一個字的詞不檢查');

-- 存草稿 --------------------------------------------------------------------
select throws_ok(format($$ select public.complete_seasonal_draft(%L, repeat('字', 21), '短文') $$, :'job'), '23514', null, '標題太長存不進去');
select is(public.complete_seasonal_draft(:'job', '小寒大寒', '一月的短文'), 'ai', 'AI 寫的草稿');
select is((select status || ' ' || source || ' ' || title || ' ' || body from public.seasonal_cards where year = 2027 and month = 1), 'draft ai 小寒大寒 1 月好。一月的短文', '存成草稿，短文前面接那個月的問候語');
select is((select status from public.background_jobs where id = :'job'), 'done', '任務完成');
select ok(not exists (select 1 from public.posts where kind = 'seasonal'), '草稿不會出現在動態');
select id as card from public.seasonal_cards where year = 2027 and month = 1 \gset
select is((select array_agg(user_id) from public.notifications where type = 'seasonal_draft'), array[:'m'::uuid], '只通知系統管理員');
select id as nid from public.notifications where type = 'seasonal_draft' \gset
select throws_ok(format($$ select public.complete_seasonal_draft(%L) $$, :'job'), 'P0002', null, '完成的任務不能再完成一次');

-- 已經有草稿：不排、不覆蓋、不再通知
select private.enqueue_seasonal_draft('2026-12-25 01:00+00');
select ok(not exists (select 1 from public.background_jobs where kind = 'seasonal_draft' and status = 'pending'), '已經有那一張就不排');
insert into public.background_jobs (kind, dedupe_key, payload) values ('seasonal_draft', '2027-01', '{"year": 2027, "month": 1}');
select public.claim_background_jobs('seasonal_draft', 1);
select id as job2 from public.background_jobs where kind = 'seasonal_draft' and status = 'running' \gset
select is(public.seasonal_draft_context(:'job2'), '{"exists": true}'::jsonb, '已經有了就不用寫');
select is(public.complete_seasonal_draft(:'job2', '新的', '新的'), 'exists', '不覆蓋');
select is((select title from public.seasonal_cards where id = :'card'), '小寒大寒', '原本的還在');
select is((select count(*)::int from public.notifications where type = 'seasonal_draft'), 1, '不再通知一次');

-- 程式版本 ------------------------------------------------------------------
update public.dict_calendar set data = data - 'greetings';
select is((select body from private.seasonal_template(2030, 9)), '市場上，文旦正好。', '字典沒有問候語也能寫');
update public.dict_calendar set data = data || '{"greetings": ["1 月好。", "2 月好。", "3 月好。", "4 月好。", "5 月好。", "6 月好。", "7 月好。", "8 月好。", "9 月好。", "10 月好。", "11 月好。", "12 月好。"]}';
select is((select title from private.seasonal_template(2027, 1)), '1 月，小寒和大寒', '標題是節氣');
select is((select body from private.seasonal_template(2027, 1)),
  '1 月好。這個月有 5 日的小寒、15 日的臘八、20 日的大寒。市場上，芥菜、茼蒿、菠菜、蜜棗、土魠魚正好。', '日期與食材，照蔬菜、水果、海鮮');
select is((select title || '／' || body from private.seasonal_template(2030, 9)), '9 月的當季食材／9 月好。市場上，文旦正好。', '沒有日曆：只寫食材');
select is((select title || '／' || body from private.seasonal_template(2030, 4)), '4 月的當季食材／4 月好。4 月到了。', '什麼都沒有也不會壞');
insert into public.background_jobs (kind, dedupe_key, payload) values ('seasonal_draft', '2027-02', '{"year": 2027, "month": 2}');
select public.claim_background_jobs('seasonal_draft', 1);
select id as job3 from public.background_jobs where kind = 'seasonal_draft' and status = 'running' \gset
select is(public.complete_seasonal_draft(:'job3'), 'template', '沒給文字就用程式版本');
select is((select source || ' ' || title from public.seasonal_cards where year = 2027 and month = 2), 'template 2 月，立春', '標出是程式版本');

-- 給管理員的通知 --------------------------------------------------------------
select tests.login_as(:'m');
select is((select seasonal from public.my_notifications() where id = :'nid'), '{"year": 2027, "month": 1, "source": "ai"}'::jsonb, '通知中心帶月份與來源');
select is((select actor_count from public.my_notifications() where id = :'nid'), 0, '沒有動作的人');
select tests.logout();
select is(private.last_friend_activity(:'m'), null, '不算朋友的動靜');

-- 推播的訂閱：每個人一支手機
insert into auth.sessions (id, user_id, created_at, updated_at) select gen_random_uuid(), u, now(), now() from unnest(array[:'m', :'v', :'o', :'x']::uuid[]) u;
insert into public.push_subscriptions (user_id, endpoint, p256dh, auth_secret, platform)
  select u, 'https://push.example.test/' || u, repeat('p', 87), repeat('a', 22), 'ios' from unnest(array[:'m', :'v', :'o', :'x']::uuid[]) u;
select is(public.push_prepare(:'nid') -> 'seasonal', '{"year": 2027, "month": 1, "source": "ai"}'::jsonb, '推播也帶月份與來源');

-- 發佈 ----------------------------------------------------------------------
delete from vault.secrets where name in ('push_url', 'background_jobs_token');
select vault.create_secret('https://push.example.test/fn', 'push_url');
select vault.create_secret('test-token', 'background_jobs_token');
select is(public.push_prepare_seasonal(:'card'), null, '還沒發佈的不推');
select private.publish_seasonal_card('2027-01-01 00:00+00');
select is((select status || ' ' || (published_at = '2027-01-01 00:00+00') from public.seasonal_cards where id = :'card'), 'published true', '改成已發佈');
select is((select kind || ' ' || visibility || ' ' || (author_id is null) || ' ' || (published_at = '2027-01-01 00:00+00') from public.posts where id = :'card'),
  'seasonal friends true true', '動態的 ID 等於時節卡');
select is((select count(*)::int from net.http_request_queue where convert_from(body, 'utf8')::jsonb = jsonb_build_object('seasonal_card_id', :'card')), 1, '叫 push 送推播');
select private.publish_seasonal_card('2027-01-01 00:05+00');
select is((select count(*)::int from net.http_request_queue where convert_from(body, 'utf8')::jsonb ? 'seasonal_card_id'), 1, '發佈過就什麼都不做');
select ok(not exists (select 1 from public.notifications where type <> 'seasonal_draft' and seasonal_card_id is null and user_id = :'v'), '發佈不進通知中心');

-- 沒有草稿：先用程式版本建一張再發佈
delete from public.seasonal_cards where year = 2027 and month = 2;
select private.publish_seasonal_card('2027-01-31 23:59:59+00');
select is((select status || ' ' || source from public.seasonal_cards where year = 2027 and month = 2), 'published template', '台灣時間已經是 2 月；沒有草稿也照常發佈');
delete from public.seasonal_cards where year = 2026;
select is(private.data_invariants() ->> 'seasonal_post_mismatch', '0', '每張發佈的都有動態');

-- 沒設定推播：照常發佈
delete from vault.secrets where name in ('push_url', 'background_jobs_token');
select lives_ok($$ select private.publish_seasonal_card('2027-03-01 00:00+00') $$, '沒有推播的設定也能發佈');

-- 時節卡推播送給誰 -------------------------------------------------------------
create function tests.seasonal_targets(p_card uuid) returns uuid[] language sql as $$
  select array_agg(split_part(e ->> 'endpoint', '/', 4)::uuid order by e ->> 'endpoint')
  from jsonb_array_elements(public.push_prepare_seasonal(p_card) -> 'subscriptions') e
  where split_part(e ->> 'endpoint', '/', 3) = 'push.example.test'
$$;
update public.user_profiles set status = 'suspended' where user_id = :'x';
select tests.login_as(:'o');
select lives_ok($$ update public.user_settings set notify = notify || '{"seasonal_card": false}' where user_id = auth.uid() $$, '可以關掉時節卡的推播');
select tests.logout();
select is(tests.seasonal_targets(:'card'), (select array_agg(u order by u::text) from unnest(array[:'m', :'v']::uuid[]) u), '關掉的、停用的不送');
select is(public.push_prepare_seasonal(:'card') ->> 'title', '小寒大寒', '推播的標題是卡片的標題');
delete from auth.sessions where user_id = :'v';
select is(tests.seasonal_targets(:'card'), array[:'m'::uuid], '登出的手機不送');

-- AI 用量：沒有使用者 -----------------------------------------------------------
delete from public.ai_spend_monthly;
select lives_ok($$ select public.ai_record_usage(null, 'seasonal_card', 'claude-sonnet-5-5', 100, 50, 0, 0, 0.01, true, 20, repeat('a', 32), null) $$, '沒有使用者也能記用量');
select is((select array_agg(scope || ' ' || call_count) from public.ai_spend_monthly), array['global 1'], '只算進全站的花費');
select public.ai_record_outcome(null, 'seasonal_card', 'rewritten');
select is((select outcome from public.ai_usage_records where task = 'seasonal_card'), 'rewritten', '結果記得到');
select is(public.ai_guard_check(null, true) ->> 'verdict', 'ok', '沒有使用者時只看全站預算');
select is((select count(*)::int from jsonb_array_elements(public.admin_get_ai_usage(:'m') -> 'by_task') t where t ->> 'task' = 'seasonal_card'), 1, '後台的用量看得到');

-- 權限 ----------------------------------------------------------------------
select tests.login_as(:'m');
select throws_ok($$ select public.seasonal_draft_context(gen_random_uuid()) $$, '42501', null, 'App 不能讀草稿要用的事實');
select throws_ok($$ select public.complete_seasonal_draft(gen_random_uuid()) $$, '42501', null, 'App 不能存草稿');
select throws_ok($$ select public.push_prepare_seasonal(gen_random_uuid()) $$, '42501', null, 'App 拿不到訂閱');
select throws_ok($$ select private.publish_seasonal_card() $$, '42501', null, 'App 不能發佈');
select tests.logout();

select * from finish();
rollback;
