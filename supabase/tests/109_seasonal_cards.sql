-- 時節卡的資料與可見範圍（2-118；02 G〈時節卡〉、05〈可見範圍〉）
-- V 看的人；F 是 V 的好友；G 是 F 的好友、和 V 不認識；S 誰都不認識；B 和 V 互相封鎖、是 F 的好友；N 發佈之後才加入
begin;
select plan(66);

select tests.create_user('v@zhusha.test') as v \gset
select tests.create_user('f@zhusha.test') as f \gset
select tests.create_user('g@zhusha.test') as g \gset
select tests.create_user('s@zhusha.test') as s \gset
select tests.create_user('b@zhusha.test') as b \gset
insert into public.friendships (user_low_id, user_high_id, status, requested_by, via, accepted_at)
select least(x, y), greatest(x, y), 'accepted', x, 'invite', now()
from (values (:'v'::uuid, :'f'::uuid), (:'f', :'g'), (:'f', :'b')) t(x, y);
insert into public.blocks (user_id, blocked_user_id) values (:'v', :'b');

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
select throws_ok($$ insert into public.seasonal_cards (year, month, source, title, body) values (2027, 4, 'ai', 'x', repeat('字', 151)) $$, '23514', null, '短文最多 150 字');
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
select is((select array_agg(f.kind) from public.feed_page() f), array['seasonal', 'seasonal'], '沒有朋友的人，動態裡是每一張發佈過的');
select is((select p.seasonal ->> 'month' from public.post_card(:'card') p), '2', '單一動態也帶年月');
select is((select count(*)::int from public.post_card(:'draft')), 0, '草稿沒有動態');
select tests.logout();

select tests.create_user('n@zhusha.test') as n \gset
select tests.login_as(:'n');
select ok(exists (select 1 from public.feed_page() f where f.post_id = :'card'), '發佈之後才加入的人看得到');
select ok(exists (select 1 from public.feed_page() f where f.post_id = :'prev'), '加入之前的月份也看得到');
select tests.logout();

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

-- 留言：只看得到自己和好友開的那幾串 ----------------------------------------
select private.uuid_v7() as cf \gset
select private.uuid_v7() as cs \gset
select private.uuid_v7() as cb \gset
select private.uuid_v7() as cv \gset
select private.uuid_v7() as rg \gset
select private.uuid_v7() as rb \gset
select private.uuid_v7() as rf_on_g \gset
select private.uuid_v7() as cg \gset
select tests.login_as(:'f');
select public.add_comment(:'cf', :'card', '朋友：想煮湯圓');
select public.toggle_reaction(:'card', 'want_to_learn');
select tests.login_as(:'s');
select public.add_comment(:'cs', :'card', '陌生人的留言');
select public.toggle_reaction(:'card', 'want_to_learn');
select public.toggle_reaction(:'card', 'fire');
select tests.login_as(:'g');
select public.add_comment(:'cg', :'card', 'G 自己開一串');
select public.add_comment(:'rg', :'card', 'G 回覆朋友', :'cf');
select tests.login_as(:'b');
select public.add_comment(:'cb', :'card', '封鎖的人的留言');
select public.add_comment(:'rb', :'card', '封鎖的人回覆朋友', :'cf');
select public.toggle_reaction(:'card', 'yummy');
select tests.login_as(:'f');
select public.add_comment(:'rf_on_g', :'card', '朋友回覆 G', :'cg');
select tests.login_as(:'v');
select public.add_comment(:'cv', :'card', '我的留言');
select public.toggle_reaction(:'card', 'yummy');

select set_eq($$ select id from public.comments $$, array[:'cf', :'rg', :'cv']::uuid[],
  '看得到自己的、好友的、好友那則底下不認識的人的回覆；陌生人的、封鎖的人的、好友在陌生人那一串的回覆看不到');
select set_eq(format($$ select user_id from public.reactions where post_id = %L $$, :'card'), array[:'v', :'f']::uuid[], '反應只看得到自己和好友的');
select is((select reactor_count from public.post_social(array[:'card']::uuid[])), 2, '「N 人按了」只算自己和好友');
select is((select comment_count from public.post_social(array[:'card']::uuid[])), 3, '留言數和看得到的一樣');
select is((select jsonb_agg(r ->> 'kind' order by r ->> 'kind') from public.post_social(array[:'card']::uuid[]) p, jsonb_array_elements(p.reactions) r),
  '["want_to_learn", "yummy"]'::jsonb, '反應的種類不含陌生人按的');
select is((select array_agg(distinct p.user_id) from public.post_reactors(:'card') p) @> array[:'v', :'f']::uuid[]
  and (select count(distinct p.person) from public.post_reactors(:'card') p) = 2, true, '誰按了只列自己和好友，沒有匿名的人');
select ok((select bool_and(c ->> 'text' not in ('陌生人的留言', '封鎖的人的留言', '封鎖的人回覆朋友', 'G 自己開一串', '朋友回覆 G'))
  from public.post_social(array[:'card']::uuid[]) p, jsonb_array_elements(p.preview_comments) c), '卡片上的留言預覽也是');

-- 身分：在時節卡留言不會讓所有人看到自己的暱稱
select is((select count(*)::int from public.user_identities where user_id = :'s'), 0, '看不到陌生人的暱稱');
select is((select count(*)::int from public.user_identities where user_id = :'g'), 1, '回覆了好友的人看得到暱稱（和一般動態一樣）');
select tests.login_as(:'s');
select is((select count(*)::int from public.user_identities where user_id in (:'v', :'f', :'g')), 0, '陌生人也看不到我們的');
select set_eq($$ select id from public.comments $$, array[:'cs']::uuid[], '陌生人只看得到自己的留言');
select is((select reactor_count from public.post_social(array[:'card']::uuid[])), 1, '陌生人只算到自己的反應');

-- 回覆、按愛心：看不到的留言當作不存在
select tests.login_as(:'v');
select throws_ok(format($$ select public.add_comment(private.uuid_v7(), %L, '偷回', %L) $$, :'card', :'cs'), '23514', 'comment_reply_invalid', '不能回覆看不到的留言');
select throws_ok(format($$ select public.toggle_comment_reaction(%L) $$, :'cs'), 'P0002', 'comment_not_found', '不能對看不到的留言按愛心');
select throws_ok(format($$ select public.comment_reactors(%L) $$, :'cs'), 'P0002', 'comment_not_found', '不能問看不到的留言誰按了愛心');
select ok(public.toggle_comment_reaction(:'rg'), '好友那一串裡不認識的人的回覆可以按愛心');
select is((select count from public.comment_hearts(:'card') where comment_id = :'rg'), 1, '愛心數');
select throws_ok(format($$ select public.delete_comment(%L) $$, :'cf'), '42501', 'comment_forbidden', '沒有作者，所以只有留言的人能刪');

-- 通知：沒有「在你的動態留言」；回覆與愛心照常
select tests.logout();
select is((select count(*)::int from public.notifications where post_id = :'card' and type in ('comment', 'reaction')), 0, '時節卡沒有作者，留言與反應不通知任何人');
select ok(exists (select 1 from public.notifications where post_id = :'card' and type = 'comment_reply' and user_id = :'f'), '回覆照常通知');
select ok(exists (select 1 from public.notifications where post_id = :'card' and type = 'comment_reaction' and user_id = :'g'), '留言的愛心照常通知');
select tests.login_as(:'f');
select is((select post_kind from public.my_notifications() where type = 'comment_reply'), 'seasonal', '通知中心看得到，而且知道是時節卡');

-- 好友刪掉開頭那則：底下的回覆照樣跟著他算
select public.delete_comment(:'cf');
select tests.login_as(:'v');
select ok(exists (select 1 from public.comments where id = :'rg'), '開頭那則刪掉了，回覆還看得到');
-- 解除好友之後
select public.remove_friend(:'f');
select set_eq($$ select id from public.comments $$, array[:'cv']::uuid[], '解除好友後只剩自己的');
select is((select comment_count from public.post_social(array[:'card']::uuid[])), 1, '留言數跟著變');
select tests.logout();

-- 同一串的新回覆（thread_reply）：只通知看得到那則回覆的人 ------------------------
select private.uuid_v7() as t1 \gset
select tests.login_as(:'f');
select public.add_comment(:'t1', :'card', '這個月想煮什麼');
select tests.login_as(:'g');
select public.add_comment(private.uuid_v7(), :'card', 'G 回覆', :'t1');
select tests.logout();
delete from public.notifications where post_id = :'card';
select tests.login_as(:'b');
select public.add_comment(private.uuid_v7(), :'card', 'B 回覆', :'t1');
select tests.logout();
select set_eq(format($$ select user_id, type from public.notifications where post_id = %L $$, :'card'),
  format($$ values (%L::uuid, 'comment_reply'), (%L, 'thread_reply') $$, :'f', :'g'), '開串的人與回覆過的人各收到一則');
select tests.login_as(:'g');
select public.remove_friend(:'f');
select tests.logout();
delete from public.notifications where post_id = :'card';
select tests.login_as(:'b');
select public.add_comment(private.uuid_v7(), :'card', 'B 再回覆', :'t1');
select tests.logout();
select ok(not exists (select 1 from public.notifications where post_id = :'card' and user_id = :'g'), '和開串的人不是好友了，看不到新回覆，也不通知');
select ok(exists (select 1 from public.notifications where post_id = :'card' and user_id = :'f' and type = 'comment_reply'), '開串的人照常收到');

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
