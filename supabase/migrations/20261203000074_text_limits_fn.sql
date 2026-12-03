-- 字數上限給 App 讀。app_config 不開放給 App 直接讀，輸入框要顯示並限制字數，所以用函式回傳 text_limits
create function public.text_limits()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select a.text_limits from public.app_config a;
$$;

revoke all on function public.text_limits() from public, anon;
grant execute on function public.text_limits() to authenticated;
