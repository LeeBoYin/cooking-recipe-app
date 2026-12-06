-- 一次性重抓已經存在的祖先（16 第六節 maintenance 的 refresh_ancestors）
-- 要重抓的：Facebook、Instagram 的祖先（以前不抓，卡片是空的），以及縮圖網址會過期、還沒存副本的。
-- 依 id 往後一頁一頁拿（p_after 是上一頁最後一個 id），重抓失敗的不會被一直重拿。只給 service_role。

create function public.list_ancestors_to_refresh(p_after uuid default null, p_limit integer default 20)
returns table (id uuid, key text, url text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.key, a.url
  from public.ancestors a
  where (p_after is null or a.id > p_after)
    and (
      a.domain ~ '(^|\.)(facebook|fb|instagram)\.com$'
      or (a.thumbnail_url ~* '[?&](oe|x-expires|expires|x-amz-expires|x-goog-expires)='
          and a.thumbnail_url !~ '/storage/v1/object/public/link-thumbnails/')
    )
  order by a.id
  limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
revoke execute on function public.list_ancestors_to_refresh(uuid, integer) from public, anon, authenticated;
grant execute on function public.list_ancestors_to_refresh(uuid, integer) to service_role;
