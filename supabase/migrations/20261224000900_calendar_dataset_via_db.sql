-- 辦公日曆的下載清單改由資料庫主機抓：data.gov.tw 對 Edge Function 的請求回 403。
-- pg_net 是非同步的：request 交易提交後才送出，background-jobs 再用 response 輪詢結果。網址寫死，不能指定別的。
create function public.request_calendar_dataset()
returns bigint
language sql
security definer
set search_path = ''
as $$
  select net.http_get(url := 'https://data.gov.tw/api/v2/rest/dataset/14718', timeout_milliseconds := 20000);
$$;
revoke execute on function public.request_calendar_dataset() from public, anon, authenticated;
grant execute on function public.request_calendar_dataset() to service_role;

-- 還沒回來是 null
create function public.calendar_dataset_response(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('status', r.status_code, 'content', r.content, 'timed_out', r.timed_out, 'error', r.error_msg)
  from net._http_response r
  where r.id = p_id;
$$;
revoke execute on function public.calendar_dataset_response(bigint) from public, anon, authenticated;
grant execute on function public.calendar_dataset_response(bigint) to service_role;
