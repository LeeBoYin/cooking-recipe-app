-- 拿掉或放回一篇延伸閱讀：同一個網址在每個月份、每樣食材的都一起（16 第六節）
-- 沿用的文章每個月各存一列。只改點的那一列時，已經排好的下個月還看得到；放回來時別的月份也還擋著它。
-- 有任何一列和要的結果不同就對齊，已經是那個結果的不動（保留原本拿掉的時間）。
create or replace function public.admin_set_seasonal_link_hidden(p_admin uuid, p_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.seasonal_links;
begin
  perform private.assert_admin(p_admin);
  if p_hidden is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  select * into v_row from public.seasonal_links l where l.id = p_id;
  if not found then
    raise exception 'seasonal_link_not_found' using errcode = 'P0002';
  end if;
  update public.seasonal_links l set hidden_at = case when p_hidden then now() end
    where l.url = v_row.url and (l.hidden_at is not null) <> p_hidden;
  if not found then
    return;
  end if;
  perform private.audit_admin(p_admin, case when p_hidden then 'seasonal_link.hide' else 'seasonal_link.restore' end, 'seasonal_link', p_id::text,
    jsonb_build_object('month', v_row.year || '-' || lpad(v_row.month::text, 2, '0'), 'item', v_row.item_name, 'title', v_row.title));
end;
$$;
