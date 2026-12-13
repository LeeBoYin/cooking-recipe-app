-- 丟棄草稿專用（2-45）：只刪還是草稿的紀錄。
-- 一份草稿在別台裝置發佈後，這台裝置丟棄時不能把已發佈的紀錄刪掉（delete_cook 會把它放進最近刪除），
-- 別台改過的草稿也不蓋掉。delete_cook 不變，舊版 App 照常能用。
create function public.discard_draft(p_id uuid, p_expected_updated_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
begin
  -- 鎖住這一列：和另一台裝置的發佈（publish_cook 也鎖同一列）排隊，檢查完到刪除之間不會被改
  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'draft' then
    raise exception 'cook_not_draft' using errcode = '23514';
  end if;
  if p_expected_updated_at is not null and v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;
  delete from public.cooks c where c.id = p_id;
  if v_cook.version_id is not null then
    perform private.drop_version_if_empty(v_cook.version_id);
  end if;
end;
$$;

revoke execute on function public.discard_draft(uuid, timestamptz) from public, anon, service_role;
grant execute on function public.discard_draft(uuid, timestamptz) to authenticated;
