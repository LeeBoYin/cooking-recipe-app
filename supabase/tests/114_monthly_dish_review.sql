-- 2-133 每月檢討字典：滿 20 個才排、只送可以列的名稱、不重送、字典補了建議會消失、權限（02 N〈字典審查〉、16 第五節）
begin;
select plan(47);

select tests.create_user('admin@zhusha.test') as admin \gset
select tests.create_user('a@zhusha.test') as a \gset
select tests.create_user('b@zhusha.test') as b \gset
update public.user_profiles set role = 'system_admin' where user_id = :'admin';
update public.app_config set ai_enabled = true, ai_monthly_budget_usd = 18;
delete from public.ai_spend_monthly;
delete from public.background_jobs where kind = 'dish_review';

insert into public.dishes (id, origin, name, aliases, match_terms, deprecated) values
  ('zz-jelly', 'dictionary', '測試凍', '{測試果凍,甲,乙,丙,丁,第六個別名}', private.match_terms('測試凍', '{測試果凍}'), false),
  ('zz-soup', 'dictionary', '測試湯品', '{}', private.match_terms('測試湯品', '{}'), false);

create function tests.mk(p_user uuid, p_title text, p_suggested text default null) returns uuid language plpgsql as $$
declare v uuid := private.uuid_v7();
begin
  insert into public.versions (id, user_id) values (v, p_user);
  insert into public.cooks (id, user_id, version_id, title, body, cooked_on, status, published_at)
    values (private.uuid_v7(), p_user, v, p_title, '私人內文', '2026-11-01', 'published', now());
  if p_suggested is not null then
    insert into private.version_suggested_names (version_id, name) values (v, p_suggested);
  end if;
  return v;
end $$;
create function tests.jobs() returns integer language sql as $$
  select count(*)::int from public.background_jobs where kind = 'dish_review' and status = 'pending' $$;
-- 領一個任務
create function tests.claim() returns uuid language sql as $$
  update public.background_jobs set status = 'running', attempts = 1, locked_at = now()
    where kind = 'dish_review' and status = 'pending' returning id $$;
create function tests.item(p_key text, p_kind text, p_dish text default null, p_new text default null, p_issue text default null, p_issue_dish text default null)
returns jsonb language sql as $$
  select jsonb_build_object('key', p_key, 'kind', p_kind, 'dish_id', p_dish, 'new_name', p_new, 'reason', '測試的理由', 'issue', p_issue, 'issue_dish_id', p_issue_dish) $$;
create function tests.suggestion(p_admin uuid, p_name text) returns jsonb language sql as $$
  select x -> 'suggestion' from jsonb_array_elements(public.admin_list_unmatched_dishes(p_admin, 'all')) x where x ->> 'name' = p_name $$;

---------------------------------------------------------------------------
-- 滿 20 個才排
---------------------------------------------------------------------------
delete from public.wishes;
update public.cooks set deleted_at = now();
-- 18 個一個人寫過、有通用菜名的；1 個兩個人寫過的；1 個只有原文的（不能列，不算）
select tests.mk(:'a', '老王家的神秘菜' || n, '通用菜' || chr(19968 + n)) from generate_series(1, 18) n;
select tests.mk(:'a', '兩人都寫的測試凍凍'), tests.mk(:'b', '兩人都寫的測試凍凍');
select tests.mk(:'a', '只有原文的秘密');
select private.refresh_unmatched_dish_names();
select is((select count(*)::int from private.pending_dish_names()), 19, '一個人寫過、沒有通用菜名的不算');
select private.enqueue_dish_review();
select is(tests.jobs(), 0, '19 個：不排，不花錢');

select tests.mk(:'b', '阿傑的獨家配方', '測試湯') as last_one \gset
select private.refresh_unmatched_dish_names();
update public.app_config set ai_enabled = false;
select private.enqueue_dish_review();
select is(tests.jobs(), 0, 'AI 關閉：這個月跳過');
update public.app_config set ai_enabled = true, ai_monthly_budget_usd = 0;
select private.enqueue_dish_review();
select is(tests.jobs(), 0, '預算用完：這個月跳過');
update public.app_config set ai_monthly_budget_usd = 18;
update public.unmatched_dish_names set review_status = 'seen' where name_key = '測試湯';
select private.enqueue_dish_review();
select is(tests.jobs(), 0, '標過「已看過」的不算');
update public.unmatched_dish_names set review_status = 'skip' where name_key = '測試湯';
select private.enqueue_dish_review();
select is(tests.jobs(), 0, '標過「不收」的不算');
update public.unmatched_dish_names set review_status = 'new' where name_key = '測試湯';
select private.enqueue_dish_review('2027-01-09 21:00+00');
select private.enqueue_dish_review('2027-01-09 21:00+00');
select is((select array_agg(dedupe_key || payload::text) from public.background_jobs where kind = 'dish_review'),
  array['2027-01{"batch": 1}'], '滿 20 個才排，重複排只有一個；月份照台灣時間');
select is((select schedule from cron.job where jobname = 'dish-review'), '0 21 9 * *', '每月 10 日台灣 5:00');

---------------------------------------------------------------------------
-- 讀內容：只有可以列的名稱
---------------------------------------------------------------------------
select throws_ok(format('select public.dish_review_context(%L)', (select id from public.background_jobs where kind = 'dish_review')), 'P0002', 'job_not_running', '沒領的任務不能讀');
select tests.claim() as j1 \gset
set local role service_role;
select public.dish_review_context(:'j1') as ctx \gset
reset role;
select is(jsonb_array_length(:'ctx'::jsonb -> 'names'), 20, '20 個菜名');
select ok((:'ctx'::jsonb -> 'names')::text !~ '老王|神秘|阿傑|獨家|原文|秘密|私人', '沒有只有一個人寫過的原文，也沒有內文');
select ok((:'ctx'::jsonb -> 'names') @> '[{"name": "兩人都寫的測試凍凍"}, {"name": "測試湯"}]', '兩個人寫過的送菜名，一個人的送通用菜名');
select set_eq(format($$select distinct k from jsonb_array_elements(%L::jsonb -> 'names') x, jsonb_object_keys(x) k$$, :'ctx'),
  array['key', 'name', 'candidates'], '沒有人數、時間、是誰寫的');
select set_eq(format($$select jsonb_object_keys(%L::jsonb)$$, :'ctx'), array['ai_enabled', 'names', 'dictionary'], '最外層的欄位');
select is((select x -> 'candidates' -> 0 from jsonb_array_elements(:'ctx'::jsonb -> 'names') x where x ->> 'name' = '測試湯'),
  '{"id": "zz-soup", "name": "測試湯品", "aliases": []}'::jsonb, '候選帶 ID、名稱、別名');
select ok((select max(jsonb_array_length(x -> 'candidates')) <= 8 and max(jsonb_array_length(c -> 'aliases')) = 5
  from jsonb_array_elements(:'ctx'::jsonb -> 'names') x left join lateral jsonb_array_elements(x -> 'candidates') c on true), '候選最多 8 道、別名最多 5 個');
select ok((:'ctx'::jsonb -> 'dictionary') @> '[{"id": "zz-jelly", "name": "測試凍"}]', '字典給程式檢查用');

---------------------------------------------------------------------------
-- 存建議：同一批不重送，剩下的排下一批
---------------------------------------------------------------------------
select throws_ok(format($$select public.complete_dish_review(%L, '[{"key": "x"}]', 'm')$$, :'j1'), '22023', null, '格式不對的不收');
select is(public.complete_dish_review(:'j1', jsonb_build_array(
  tests.item('兩人都寫的測試凍凍', 'alias', 'zz-jelly'),
  tests.item('測試湯', 'new_dish', null, '測試湯'),
  tests.item('通用菜' || chr(19968 + 1), 'not_dish'),
  tests.item('通用菜' || chr(19968 + 2), 'too_broad'),
  tests.item('通用菜' || chr(19968 + 3), 'new_dish', null, '測試凍'),
  tests.item('通用菜' || chr(19968 + 4), 'alias', null, null, 'invalid'),
  tests.item('通用菜' || chr(19968 + 5), 'new_dish', null, '測試果凍', 'taken', 'zz-jelly'),
  tests.item('已經不在的菜名', 'not_dish')), 'claude-sonnet-5-5'), 7, '存了 7 筆，菜名不在的跳過');
select is((select status from public.background_jobs where id = :'j1'), 'done', '任務完成');
select is((select payload from public.background_jobs where kind = 'dish_review' and status = 'pending'), '{"batch": 2}'::jsonb, '還有沒檢討的：排下一批');
select throws_ok(format($$select public.complete_dish_review(%L, '[]', 'm')$$, :'j1'), 'P0002', 'job_not_running', '做完的任務不能再存');
select tests.claim() as j2 \gset
select public.dish_review_context(:'j2') as ctx2 \gset
select is(jsonb_array_length(:'ctx2'::jsonb -> 'names'), 13, '有建議的不再送');
select ok(not (:'ctx2'::jsonb -> 'names') @> '[{"name": "測試湯"}]', '同一個菜名不重送');

-- 跳過：不排下一批
set local role service_role;
select is(public.complete_dish_review(:'j2'), 0, '沒有給建議：跳過（背景工作用 service_role 呼叫）');
reset role;
select is(tests.jobs(), 0, '跳過時不排下一批');
select private.enqueue_dish_review();
select is(tests.jobs(), 0, '有建議的不算新的：剩 13 個，下個月也不排');
-- 一次最多 10 批
insert into public.background_jobs (kind, dedupe_key, payload, status, attempts, locked_at) values ('dish_review', 't10', '{"batch": 10}', 'running', 1, now()) returning id as j10 \gset
select public.complete_dish_review(:'j10', jsonb_build_array(tests.item('通用菜' || chr(19968 + 6), 'not_dish')), 'm');
select is(tests.jobs(), 0, '第 10 批之後不再排');

---------------------------------------------------------------------------
-- 後台看到的
---------------------------------------------------------------------------
set local role service_role;
select public.admin_list_unmatched_dishes(:'admin', 'all') as list \gset
reset role;
select is(tests.suggestion(:'admin', '兩人都寫的測試凍凍'),
  '{"kind": "alias", "dish_id": "zz-jelly", "dish_name": "測試凍", "new_name": null, "reason": "測試的理由", "issue": null, "issue_dish_name": null}'::jsonb, '補別名');
select is(tests.suggestion(:'admin', '通用菜' || chr(19968 + 3)) - 'reason',
  '{"kind": "new_dish", "dish_id": null, "dish_name": null, "new_name": "測試凍", "issue": "taken", "issue_dish_name": "測試凍"}'::jsonb, '新菜名其實已經在字典裡：資料庫再擋一次');
select is(tests.suggestion(:'admin', '通用菜' || chr(19968 + 5)) ->> 'issue_dish_name', '測試凍', '沒通過檢查的寫出是哪一道');
select is((select count(distinct (select array_agg(k order by k) from jsonb_object_keys(x) k))::int from jsonb_array_elements(:'list'::jsonb) x), 1, '有沒有建議，每一列的欄位都一樣');
select is((select array_agg(k order by k) from jsonb_object_keys(:'list'::jsonb -> 0) k), array['name', 'name_key', 'review_status', 'suggestion'], '不回人數、筆數、時間');
select is((select count(distinct (select array_agg(k order by k) from jsonb_object_keys(x -> 'suggestion') k))::int
  from jsonb_array_elements(:'list'::jsonb) x where x -> 'suggestion' <> 'null'), 1, '每個建議的欄位也都一樣');
select ok(:'list' !~ '老王|神秘|阿傑|獨家|原文|秘密', '清單沒有一個人寫過的原文');

-- 標過之後建議留著；每天的匯總也不會蓋掉
select public.admin_review_dish_name(:'admin', '兩人都寫的測試凍凍', 'seen');
select private.refresh_unmatched_dish_names();
select is(tests.suggestion(:'admin', '兩人都寫的測試凍凍') ->> 'kind', 'alias', '標過、重新匯總之後，建議還在');

---------------------------------------------------------------------------
-- 字典改了之後
---------------------------------------------------------------------------
-- 補了別名：菜名對到了，整列連建議一起不見
update public.dishes set match_terms = match_terms || private.match_terms('兩人都寫的測試凍凍', '{}') where id = 'zz-jelly';
select private.rematch_dishes();
select private.refresh_unmatched_dish_names();
select is(tests.suggestion(:'admin', '兩人都寫的測試凍凍'), null, '補了別名：不再列');
select is((select count(*)::int from private.dish_name_suggestions where name_key = '兩人都寫的測試凍凍'), 0, '建議一起刪掉');
-- 建議的新菜進了字典，但菜名還沒對到：建議過期，算回還沒檢討的
insert into private.dish_name_suggestions (name_key, kind, new_name, reason, model) values ('通用菜' || chr(19968 + 7), 'new_dish', '全新測試菜', '', 'm');
select is(tests.suggestion(:'admin', '通用菜' || chr(19968 + 7)) ->> 'new_name', '全新測試菜', '（建議加新的菜）');
select count(*)::int as before from private.pending_dish_names() \gset
insert into public.dishes (id, origin, name, match_terms) values ('zz-new', 'dictionary', '全新測試菜', private.match_terms('全新測試菜', '{}'));
select is(tests.suggestion(:'admin', '通用菜' || chr(19968 + 7)), 'null'::jsonb, '新菜進了字典：建議不再顯示');
select is((select count(*)::int from private.pending_dish_names()), :before + 1, '下次重新檢討');
-- 建議的那道菜淘汰了
insert into private.dish_name_suggestions (name_key, kind, dish_id, reason, model) values ('通用菜' || chr(19968 + 8), 'alias', 'zz-new', '', 'm');
update public.dishes set deprecated = true, replaced_by = 'zz-soup' where id = 'zz-new';
select is(tests.suggestion(:'admin', '通用菜' || chr(19968 + 8)), 'null'::jsonb, '建議的那道菜淘汰了：不再顯示');

---------------------------------------------------------------------------
-- 權限
---------------------------------------------------------------------------
select tests.login_as(:'a');
select throws_ok($$select public.dish_review_context(null)$$, '42501', null, 'App 讀不到要檢討的菜名');
select throws_ok($$select public.complete_dish_review(null)$$, '42501', null, 'App 不能寫建議');
select throws_ok($$select * from private.dish_name_suggestions$$, '42501', null, 'App 讀不到建議');
select tests.logout();
set local role service_role;
select throws_ok($$select * from private.dish_name_suggestions$$, '42501', null, 'service_role 也不能直接讀表');
select throws_ok($$select private.enqueue_dish_review()$$, '42501', null, 'service_role 不能自己排任務');
reset role;

select * from finish();
rollback;
