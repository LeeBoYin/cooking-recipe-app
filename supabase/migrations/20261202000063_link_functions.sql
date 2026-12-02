-- 1-09 參考連結：link Edge Function 用的資料庫函式（16 第五節、第六節）
-- rate_check（速率計數，和 AI 共用 ai_rate_counters）、find_ancestor、upsert_ancestor。
-- 三個函式都只給 service_role：祖先只由 link 函式寫入，App 只能讀（經 RLS）。

---------------------------------------------------------------------------
-- 1. 速率計數：AI 與連結共用同一張表，用 bucket 區分
---------------------------------------------------------------------------

alter table public.ai_rate_counters drop constraint ai_rate_counters_bucket_check;
alter table public.ai_rate_counters add constraint ai_rate_counters_bucket_check
  check (bucket in ('minute', 'hour', 'link_minute', 'link_hour'));

-- 條件式原子遞增：超過上限的請求不增加計數；小時先、分鐘後，分鐘被擋時把小時的還回去。
-- 回傳 true = 放行、false = 被擋；帳號不是啟用中丟 42501。p_scope：'link'（解析連結）。AI 的速率仍在 ai_guard_check 裡算（同一張表的 minute／hour）。
-- 列鎖會讓平行請求排隊，每個請求只會看到最新的計數。p_now 只有測試會帶。
create function public.rate_check(
  p_user uuid,
  p_scope text,
  p_per_minute integer,
  p_per_hour integer,
  p_now timestamptz default now()
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hour_bucket text;
  v_minute_bucket text;
  v_hour_start timestamptz := date_trunc('hour', p_now);
  v_minute_start timestamptz := date_trunc('minute', p_now);
  v_count integer;
begin
  if p_scope = 'link' then
    v_hour_bucket := 'link_hour';
    v_minute_bucket := 'link_minute';
  else
    raise exception 'invalid_scope' using errcode = '22023';
  end if;
  if p_per_minute is null or p_per_hour is null or p_per_minute < 1 or p_per_hour < p_per_minute then
    raise exception 'invalid_limits' using errcode = '22023';
  end if;

  -- 停用的帳號不能用（帳號狀態只有後端讀得到，所以在這裡一起檢查）
  if not exists (select 1 from public.user_profiles up where up.user_id = p_user and up.status = 'active') then
    raise exception 'inactive_user' using errcode = '42501';
  end if;

  insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
    values (p_user, v_hour_bucket, v_hour_start, 1)
    on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
      where rc.count < p_per_hour
    returning rc.count into v_count;
  if v_count is null then
    update public.ai_rate_counters rc set blocked = rc.blocked + 1
      where rc.user_id = p_user and rc.bucket = v_hour_bucket and rc.window_start = v_hour_start;
    return false;
  end if;

  v_count := null;
  insert into public.ai_rate_counters as rc (user_id, bucket, window_start, count)
    values (p_user, v_minute_bucket, v_minute_start, 1)
    on conflict (user_id, bucket, window_start) do update set count = rc.count + 1
      where rc.count < p_per_minute
    returning rc.count into v_count;
  if v_count is null then
    update public.ai_rate_counters rc set count = rc.count - 1, blocked = rc.blocked + 1
      where rc.user_id = p_user and rc.bucket = v_hour_bucket and rc.window_start = v_hour_start;
    return false;
  end if;
  return true;
end;
$$;
revoke execute on function public.rate_check(uuid, text, integer, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.rate_check(uuid, text, integer, integer, timestamptz) to service_role;

---------------------------------------------------------------------------
-- 2. 祖先：依鍵值查、新增或更新
---------------------------------------------------------------------------

-- link 函式查快取用。ancestors 沒有開放 service_role 直接讀，所以經這個函式
create function public.find_ancestor(p_key text)
returns public.ancestors
language sql
stable
security definer
set search_path = ''
as $$
  select a.* from public.ancestors a where a.key = p_key;
$$;
revoke execute on function public.find_ancestor(text) from public, anon, authenticated;
grant execute on function public.find_ancestor(text) to service_role;

-- 新增或更新（依 key）。同一個鍵值只有一筆，大家共用。
-- 這次抓失敗、但已經有抓到的卡片時，不蓋掉舊的內容（只回傳舊的）；其他情況整筆更新並重設 fetched_at。
create function public.upsert_ancestor(
  p_key text,
  p_url text,
  p_kind text,
  p_title text,
  p_thumbnail_url text,
  p_site_name text,
  p_domain text,
  p_embeddable boolean,
  p_fetch_status text
)
returns public.ancestors
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.ancestors;
begin
  insert into public.ancestors as a (key, url, kind, title, thumbnail_url, site_name, domain, embeddable, fetch_status, fetched_at)
    values (p_key, p_url, p_kind, nullif(btrim(p_title), ''), nullif(btrim(p_thumbnail_url), ''), nullif(btrim(p_site_name), ''),
            p_domain, coalesce(p_embeddable, false), p_fetch_status, now())
    on conflict (key) do update set
      url = excluded.url,
      kind = excluded.kind,
      title = excluded.title,
      thumbnail_url = excluded.thumbnail_url,
      site_name = excluded.site_name,
      domain = excluded.domain,
      embeddable = excluded.embeddable,
      fetch_status = excluded.fetch_status,
      fetched_at = now()
    where excluded.fetch_status <> 'failed' or a.fetch_status = 'failed'
    returning a.* into v_row;
  if v_row.id is null then
    select a.* into v_row from public.ancestors a where a.key = p_key;
  end if;
  return v_row;
end;
$$;
revoke execute on function public.upsert_ancestor(text, text, text, text, text, text, text, boolean, text) from public, anon, authenticated;
grant execute on function public.upsert_ancestor(text, text, text, text, text, text, text, boolean, text) to service_role;
