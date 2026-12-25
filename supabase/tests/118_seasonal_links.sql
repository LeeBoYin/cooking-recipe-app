-- 食材的延伸閱讀（2-146；03〈找延伸閱讀〉、16 第五、九節）。M 系統管理員；V 一般人
begin;
select plan(51);

select tests.create_user('m@zhusha.test') as m \gset
select tests.create_user('v@zhusha.test') as v \gset
update public.user_profiles set role = 'user' where role = 'system_admin';
update public.user_profiles set role = 'system_admin' where user_id = :'m';

delete from public.posts where kind = 'seasonal';
delete from public.seasonal_cards;
delete from public.seasonal_links;
delete from public.background_jobs where kind = 'seasonal_links';
delete from public.ai_spend_monthly;
update public.app_config set ai_enabled = true, ai_monthly_budget_usd = 10;

-- 自己的一份小字典，不靠匯入的內容
alter table public.dict_calendar drop constraint dict_calendar_data_check;
delete from public.dict_calendar;
insert into public.dict_calendar (data) values ('{
  "schemaVersion": 1, "seasons": [], "greetings": [], "holidays": [],
  "items": [
    {"name": "茼蒿", "group": "vegetable", "months": [1, 12]},
    {"name": "草莓", "group": "fruit", "months": [1]},
    {"name": "文旦", "group": "fruit", "months": [9]}
  ]}');

-- 權限 ----------------------------------------------------------------------
select tests.login_as(:'v');
select throws_ok('select * from public.seasonal_links', '42501', null, '不能直接讀表');
select throws_ok($$ insert into public.seasonal_links (year, month, item_name, url, title, source, position) values (2027, 1, 'x', 'https://agriharvest.tw/1', 'x', 'agriharvest', 1) $$, '42501', null, '不能新增');
select throws_ok('update public.seasonal_links set hidden_at = now()', '42501', null, '不能改');
select throws_ok('delete from public.seasonal_links', '42501', null, '不能刪');
select throws_ok('select public.seasonal_links_context(private.uuid_v7())', '42501', null, '不能叫背景工作的函式');
select throws_ok($$ select public.complete_seasonal_links(private.uuid_v7(), '[]') $$, '42501', null, '不能寫入文章');
select throws_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', private.uuid_v7(), true) $$, :'v'), '42501', null, '不能直接叫後台的函式');
select tests.logout();

-- 網站名單 --------------------------------------------------------------------
select is(private.seasonal_link_source('https://www.agriharvest.tw/archives/1'), 'agriharvest', '包含子網域');
select is(private.seasonal_link_source('https://www.newsmarket.com.tw/blog/1/'), 'newsmarket', '上下游的文章');
select ok(bool_and(private.seasonal_link_source(u) is null), '不是 https、商店、很像的網域都不收')
from unnest(array['http://agriharvest.tw/1', 'https://www.newsmarket.com.tw/shop/1', 'https://www.newsmarket.com.tw/blogger',
  'https://fakeagriharvest.tw/1', 'https://agriharvest.tw.evil.com/1', 'https://agriharvest.tw@evil.com/1', 'https://evil.com/agriharvest.tw/']) u;

-- 排任務 ----------------------------------------------------------------------
delete from vault.secrets where name = 'background_jobs_url';
select vault.create_secret('https://usnsgpcutztcmnjbqopg.supabase.co/functions/v1/background-jobs', 'background_jobs_url');
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select is((select count(*)::integer from public.background_jobs where kind = 'seasonal_links'), 0, '測試專案不自動排');
delete from vault.secrets where name = 'background_jobs_url';
select vault.create_secret('https://jgenmhtionnxpbtlcagw.supabase.co/functions/v1/background-jobs', 'background_jobs_url');
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select results_eq($$ select dedupe_key, payload from public.background_jobs where kind = 'seasonal_links' order by dedupe_key $$,
  $$ values ('2027-01:茼蒿', '{"year": 2027, "month": 1, "item": "茼蒿"}'::jsonb), ('2027-01:草莓', '{"year": 2027, "month": 1, "item": "草莓"}'::jsonb) $$,
  '正式專案：下個月的當季食材一樣一個（跨年），重複排不會多');
delete from vault.secrets where name = 'background_jobs_url';
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select is((select count(*)::integer from public.background_jobs where kind = 'seasonal_links'), 2, '本機沒有設定網址也照常排');
select is((select schedule from cron.job where jobname = 'seasonal-links'), '30 0 25 * *', '每月 25 日台灣 8:30');

-- 給背景工作的資料 --------------------------------------------------------------
insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position, hidden_at) values
  (2026, 12, '茼蒿', 'https://agriharvest.tw/old-1', '舊一', 'agriharvest', '2025-11', 1, null),
  (2026, 12, '茼蒿', 'https://agriharvest.tw/bad', '不好的', 'agriharvest', null, 2, now()),
  (2026, 11, '菠菜', 'https://agriharvest.tw/old-1', '舊一', 'agriharvest', null, 1, null),
  (2026, 11, '菠菜', 'https://agriharvest.tw/bad-2', '也不好', 'agriharvest', null, 2, now()),
  (2026, 12, '高麗菜', 'https://agriharvest.tw/other', '別的食材', 'agriharvest', null, 1, null);
select id as job from public.background_jobs where dedupe_key = '2027-01:茼蒿' \gset
select id as job2 from public.background_jobs where dedupe_key = '2027-01:草莓' \gset
select throws_ok(format($$ select public.seasonal_links_context(%L) $$, :'job'), 'P0002', null, '還沒領的任務不能讀');
select throws_ok(format($$ select public.complete_seasonal_links(%L, '[]') $$, :'job'), 'P0002', null, '還沒領的任務不能寫');
select public.claim_background_jobs('seasonal_links', 5);
select public.seasonal_links_context(:'job') as ctx \gset
select is((:'ctx'::jsonb ->> 'name') || (:'ctx'::jsonb ->> 'group') || (:'ctx'::jsonb ->> 'month'), '茼蒿vegetable1', '哪一樣食材、哪個月');
select is(:'ctx'::jsonb -> 'previous', '[{"url": "https://agriharvest.tw/old-1", "title": "舊一", "published_month": "2025-11"}]'::jsonb, '上個月同一樣食材的，不含拿掉的');
select is(:'ctx'::jsonb -> 'hidden', '["https://agriharvest.tw/bad", "https://agriharvest.tw/bad-2"]'::jsonb, '所有拿掉過的網址，不分食材與月份');
select is(:'ctx'::jsonb ->> 'exists', 'false', '這個月還沒有');

-- 寫回 ------------------------------------------------------------------------
select is(public.complete_seasonal_links(:'job', '[
  {"url": "http://agriharvest.tw/1", "title": "不是 https"},
  {"url": "https://example.com/1", "title": "不在名單上"},
  {"url": "https://agriharvest.tw/bad", "title": "拿掉過的"},
  {"url": "https://agriharvest.tw/blank", "title": " "},
  {"url": "https://www.foodnext.net/1", "title": "第一", "published_month": "2026-03"},
  {"url": "https://www.foodnext.net/1", "title": "重複"},
  {"url": "https://fae.moa.gov.tw/2", "title": "第二", "published_month": "亂寫"},
  {"url": "https://www.newsmarket.com.tw/blog/3/", "title": "第三"},
  {"url": "https://agriharvest.tw/4", "title": "第四"}]'), 3, '存三篇');
select results_eq($$ select title, source, published_month, position::int from public.seasonal_links where year = 2027 order by position $$,
  $$ values ('第一', 'foodnext', '2026-03', 1), ('第二', 'fae', null, 2), ('第三', 'newsmarket', null, 3) $$, '不合格的略過，照順序，網站代碼由資料庫判斷');
select is((select status from public.background_jobs where id = :'job'), 'done', '任務完成');
select is(public.complete_seasonal_links(:'job2', '[]'), 0, '可以是空的');
select is((select status from public.background_jobs where id = :'job2'), 'done', '空的也算完成');

delete from public.background_jobs where kind = 'seasonal_links';
select private.enqueue_seasonal_links('2026-12-31 15:00+00');
select is((select array_agg(dedupe_key) from public.background_jobs where kind = 'seasonal_links'), array['2027-01:草莓'], '已經有文章的不排');
insert into public.background_jobs (kind, dedupe_key, payload) values ('seasonal_links', 'again', '{"year": 2027, "month": 1, "item": "茼蒿"}') returning id as job3 \gset
select public.claim_background_jobs('seasonal_links', 5);
select is(public.seasonal_links_context(:'job3'), '{"exists": true}'::jsonb, '已經有文章就只回 exists');
select is(public.complete_seasonal_links(:'job3', '[{"url": "https://agriharvest.tw/new", "title": "新的"}]'), 0, '已經有就不覆蓋');

-- AI 關閉或預算用完：直接沿用上個月的 ----------------------------------------------
delete from public.background_jobs where kind = 'seasonal_links';
delete from public.seasonal_links where year = 2027;
update public.app_config set ai_enabled = false;
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select is((select count(*)::int from public.background_jobs where kind = 'seasonal_links'), 0, 'AI 關閉時不排任務');
select results_eq($$ select item_name, url, published_month from public.seasonal_links where year = 2027 $$,
  $$ values ('茼蒿', 'https://agriharvest.tw/old-1', '2025-11') $$, '沿用上個月沒被拿掉的，只有當季的食材');
delete from public.seasonal_links where year = 2027;
update public.app_config set ai_enabled = true, ai_monthly_budget_usd = 0;
select private.enqueue_seasonal_links('2026-12-25 00:30+00');
select ok((select count(*) from public.background_jobs where kind = 'seasonal_links') = 0
  and (select count(*) from public.seasonal_links where year = 2027) = 1, '預算用完也一樣');

-- 內頁 ------------------------------------------------------------------------
delete from public.seasonal_links where year = 2027;
insert into public.seasonal_links (year, month, item_name, url, title, source, published_month, position) values
  (2027, 1, '茼蒿', 'https://agriharvest.tw/1', '一', 'agriharvest', '2026-03', 1),
  (2027, 1, '茼蒿', 'https://agriharvest.tw/2', '二', 'agriharvest', null, 2);
select id as l1 from public.seasonal_links where year = 2027 and position = 1 \gset
select id as l2 from public.seasonal_links where year = 2027 and position = 2 \gset
insert into public.seasonal_cards (year, month, status, source, title, body) values (2027, 1, 'draft', 'ai', '一月', '短文');
select tests.login_as(:'v');
select is((select count(*)::int from public.seasonal_card_page(2027, 1)), 0, '還沒發佈的讀不到');
select tests.logout();
update public.seasonal_cards set status = 'published', published_at = now();
select tests.login_as(:'v');
select is((select links from public.seasonal_card_page(2027, 1)), '[
  {"item_name": "茼蒿", "title": "一", "url": "https://agriharvest.tw/1", "source": "agriharvest", "published_month": "2026-03"},
  {"item_name": "茼蒿", "title": "二", "url": "https://agriharvest.tw/2", "source": "agriharvest", "published_month": null}]'::jsonb, '發佈後讀得到，照順序');
select tests.logout();

-- 拿掉與放回 --------------------------------------------------------------------
select throws_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', true) $$, :'v', :'l1'), '42501', 'forbidden', '不是管理員不行');
select lives_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', true) $$, :'m', :'l1'), '管理員拿掉');
select tests.login_as(:'v');
select is((select jsonb_path_query_array(links, '$[*].title') from public.seasonal_card_page(2027, 1)), '["二"]'::jsonb, '拿掉的讀不到');
select tests.logout();
select is((select jsonb_path_query_array(links, '$[*].hidden') from public.admin_list_seasonal_cards(:'m')), '[true, false]'::jsonb, '後台連拿掉的也列');
select lives_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', true) $$, :'m', :'l1'), '再拿掉一次沒事');
select is((select count(*)::int from public.admin_audit_logs where action = 'seasonal_link.hide' and target_id = :'l1'), 1, '只記一次操作紀錄');
select lives_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', false) $$, :'m', :'l1'), '放回來');
select tests.login_as(:'v');
select is((select jsonb_array_length(links) from public.seasonal_card_page(2027, 1)), 2, '放回來就讀得到');
select tests.logout();
select is((select detail from public.admin_audit_logs where action = 'seasonal_link.restore' and target_id = :'l1'),
  '{"month": "2027-01", "item": "茼蒿", "title": "一"}'::jsonb, '放回也留操作紀錄');
-- 同一篇沿用到別的月份、別的食材：拿掉與放回都一起
insert into public.seasonal_links (year, month, item_name, url, title, source, position) values
  (2027, 2, '茼蒿', 'https://agriharvest.tw/1', '一', 'agriharvest', 1),
  (2027, 2, '菠菜', 'https://agriharvest.tw/1', '一', 'agriharvest', 1),
  (2027, 2, '茼蒿', 'https://agriharvest.tw/2', '二', 'agriharvest', 2);
insert into public.seasonal_cards (year, month, status, source, title, body, published_at) values (2027, 2, 'published', 'ai', '二月', '短文', now());
select public.admin_set_seasonal_link_hidden(:'m', :'l1', true);
select tests.login_as(:'v');
select is((select jsonb_path_query_array(links, '$[*].title') from public.seasonal_card_page(2027, 2)), '["二"]'::jsonb, '在 1 月拿掉，2 月已經排好的也讀不到');
select tests.logout();
select is((select count(*)::int from public.seasonal_links where url = 'https://agriharvest.tw/2' and hidden_at is not null), 0, '別篇文章不受影響');
select is((select count(*)::int from public.admin_audit_logs where action = 'seasonal_link.hide' and target_id in (select id::text from public.seasonal_links where url = 'https://agriharvest.tw/1')), 2, '一次操作只記一筆，不是每個月各一筆');
select id as l3 from public.seasonal_links where year = 2027 and month = 2 and item_name = '茼蒿' and url = 'https://agriharvest.tw/1' \gset
select public.admin_set_seasonal_link_hidden(:'m', :'l3', false);
select is((select count(*)::int from public.seasonal_links where url = 'https://agriharvest.tw/1' and hidden_at is not null), 0, '在 2 月放回來，每個月都放回來');
-- 各月不一致的舊資料：以點的那一列要的結果為準，全部對齊
update public.seasonal_links set hidden_at = now() where id = :'l1';
select public.admin_set_seasonal_link_hidden(:'m', :'l3', true);
select is((select count(*)::int from public.seasonal_links where url = 'https://agriharvest.tw/1' and hidden_at is null), 0, '有的月份已經拿掉時，其他的補齊');
update public.seasonal_links set hidden_at = null where id = :'l3';
select public.admin_set_seasonal_link_hidden(:'m', :'l3', false);
select is((select count(*)::int from public.seasonal_links where url = 'https://agriharvest.tw/1' and hidden_at is not null), 0, '這一列沒拿掉、別的月份拿掉了，放回來也會對齊');
select throws_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', true) $$, :'v', :'l3'), '42501', 'forbidden', '不是管理員還是不行');

select throws_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', private.uuid_v7(), true) $$, :'m'), 'P0002', 'seasonal_link_not_found', '找不到的文章');
select throws_ok(format($$ select public.admin_set_seasonal_link_hidden('%s', '%s', null) $$, :'m', :'l1'), '22023', 'invalid_input', '一定要說拿掉還是放回');

select * from finish();
rollback;
