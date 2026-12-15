-- 2-73 紀錄頁一次到位：一筆紀錄頁要的「其餘資料」合成一次讀完。
-- 來源（含參考連結的祖先）、用了與用在、版本歷程、接著誰做（菜名與作者名字）、作者名字、我有沒有想做、我有沒有做過同一道菜。
-- 用 SECURITY INVOKER：每一段都和手機原本各自讀的查詢一樣，看得到什麼照舊由 RLS 與原有的函式判斷，
-- 這裡不新增任何權限；看不到的來源只會是「一位朋友」，不會漏出菜名或名字。
-- 看不到那一筆紀錄（或不存在）時回 null。新函式不動任何舊函式，舊版 App 照舊各自讀。

create function public.cook_page_extras(p_cook_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_cook record;
  v_origin jsonb;
begin
  select c.user_id, c.version_id into v_cook from public.cooks c where c.id = p_cook_id;
  if not found then
    return null;
  end if;

  -- 接著、收下的來源：第一個 continue／adopt。來源那一筆、作者的暱稱都照 RLS，看不到就是空的
  select jsonb_build_object(
           'kind', s.kind,
           'source_cook_id', s.source_cook_id,
           'visible', oc.id is not null and oi.user_id is not null,
           'title', oc.title,
           'author_id', oc.user_id,
           'author_name', oi.display_name)
    into v_origin
    from public.cook_sources s
    left join public.cooks oc on oc.id = s.source_cook_id
    left join public.user_identities oi on oi.user_id = oc.user_id
    where s.cook_id = p_cook_id and s.kind in ('continue', 'adopt') and s.source_cook_id is not null
    order by s.created_at, s.id
    limit 1;

  return jsonb_build_object(
    'author_id', v_cook.user_id,
    'version_id', v_cook.version_id,
    'author_name', (select i.display_name from public.user_identities i where i.user_id = v_cook.user_id),
    'sources', coalesce((
      select jsonb_agg(to_jsonb(s) || jsonb_build_object('ancestors', to_jsonb(a)) order by s.created_at, s.id)
      from public.cook_sources s
      left join public.ancestors a on a.id = s.ancestor_id
      where s.cook_id = p_cook_id
    ), '[]'::jsonb),
    'origin', v_origin,
    'uses', coalesce((
      select jsonb_agg(to_jsonb(u) - 'ordinality' order by u.ordinality)
      from public.cook_uses(p_cook_id) with ordinality as u
    ), '[]'::jsonb),
    'history', case when v_cook.version_id is null then '[]'::jsonb else coalesce((
      select jsonb_agg(to_jsonb(h) - 'ordinality' order by h.ordinality)
      from public.version_history(v_cook.version_id) with ordinality as h
    ), '[]'::jsonb) end,
    'my_wish', (select to_jsonb(m) from public.cook_my_wish(p_cook_id) m limit 1),
    'my_cooked', (select to_jsonb(m) from public.cook_my_cooked(p_cook_id) m limit 1)
  );
end;
$$;

revoke execute on function public.cook_page_extras(uuid) from public, anon, service_role;
grant execute on function public.cook_page_extras(uuid) to authenticated;
