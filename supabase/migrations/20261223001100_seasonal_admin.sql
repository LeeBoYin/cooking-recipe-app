-- 時節卡：後台（2-121；02 N、16 第五節）
-- 管理員看得到草稿與已發佈的，改標題與短文（發佈前後都可以，改了不重推）。

-- 一個月一張、一年 12 張，不分頁。多回那個月的節氣節日落點與連假：草稿還不能用 seasonal_card_page 讀，預覽內頁要用
create function public.admin_list_seasonal_cards(p_admin uuid)
returns table (
  id uuid,
  year smallint,
  month smallint,
  status text,
  source text,
  title text,
  body text,
  edited_at timestamptz,
  published_at timestamptz,
  holidays jsonb,
  long_weekends jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.assert_admin(p_admin);
  return query
  select c.id, c.year, c.month, c.status, c.source, c.title, c.body, c.edited_at, c.published_at,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', h.holiday_id, 'date', h.date) order by h.date, h.holiday_id)
      from private.calendar_holidays(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) h
    ), '[]'::jsonb),
    coalesce((
      select jsonb_agg(jsonb_build_object('start', w.start_date, 'end', w.end_date, 'notes', to_jsonb(w.notes)) order by w.start_date)
      from private.calendar_long_weekends(make_date(c.year, c.month, 1), (make_date(c.year, c.month, 1) + interval '1 month')::date - 1) w
    ), '[]'::jsonb)
  from public.seasonal_cards c
  order by c.year desc, c.month desc;
end;
$$;
revoke execute on function public.admin_list_seasonal_cards(uuid) from public, anon, authenticated;
grant execute on function public.admin_list_seasonal_cards(uuid) to service_role;

-- 改標題與短文。長度上限和 AI 的一樣（資料表的 check）；內容沒變就什麼都不做
create function public.admin_update_seasonal_card(p_admin uuid, p_id uuid, p_title text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.seasonal_cards;
  v_title text := regexp_replace(coalesce(p_title, ''), '^\s+|\s+$', '', 'g');
  v_body text := regexp_replace(coalesce(p_body, ''), '^\s+|\s+$', '', 'g');
begin
  perform private.assert_admin(p_admin);
  if v_title = '' or char_length(v_title) > 20 or v_body = '' or char_length(v_body) > 150 then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.seasonal_cards c where c.id = p_id for update;
  if not found then
    raise exception 'seasonal_card_not_found' using errcode = 'P0002';
  end if;
  if v_row.title = v_title and v_row.body = v_body then
    return;
  end if;
  update public.seasonal_cards c set title = v_title, body = v_body, edited_at = now() where c.id = p_id;
  perform private.audit_admin(p_admin, 'seasonal_card.update', 'seasonal_card', p_id::text,
    jsonb_build_object('month', v_row.year || '-' || lpad(v_row.month::text, 2, '0'), 'status', v_row.status));
end;
$$;
revoke execute on function public.admin_update_seasonal_card(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.admin_update_seasonal_card(uuid, uuid, text, text) to service_role;
