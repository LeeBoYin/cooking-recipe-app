-- 由資料庫抓辦公日曆的下載清單：權限與回應的格式
begin;
select plan(8);

select ok(not has_function_privilege('anon', 'public.request_calendar_dataset()', 'execute'), '沒登入的不能送出');
select ok(not has_function_privilege('authenticated', 'public.request_calendar_dataset()', 'execute'), '使用者不能送出');
select ok(has_function_privilege('service_role', 'public.request_calendar_dataset()', 'execute'), '背景工作可以送出');
select ok(not has_function_privilege('authenticated', 'public.calendar_dataset_response(bigint)', 'execute'), '使用者不能讀回應');
select ok(has_function_privilege('service_role', 'public.calendar_dataset_response(bigint)', 'execute'), '背景工作可以讀回應');

-- 交易最後會 rollback，請求不會真的送出
select public.request_calendar_dataset() as id \gset
select is((select url from net.http_request_queue where id = :id), 'https://data.gov.tw/api/v2/rest/dataset/14718', '只抓固定的網址');
select is(public.calendar_dataset_response(:id), null, '還沒回來是 null');
insert into net._http_response (id, status_code, content, timed_out) values (:id, 200, '{}', false);
select is(public.calendar_dataset_response(:id),
  jsonb_build_object('status', 200, 'content', '{}', 'timed_out', false, 'error', null), '回應的格式');

select * from finish();
rollback;
