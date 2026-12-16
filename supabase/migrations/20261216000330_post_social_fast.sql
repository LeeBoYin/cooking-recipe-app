-- 2-82：post_social 每則動態只判斷一次權限
--
-- 原本用呼叫者的權限執行（SECURITY INVOKER），reactions、comments、comment_reactions
-- 的 RLS 對「每一列」各呼叫一次 private.can_view_post 與 private.is_blocked。
-- 測試站灌了 300 人、1.2 萬則動態後量到：一頁 20 則要 140～175 毫秒，略過 RLS 只要 44 毫秒。
--
-- 改成 SECURITY DEFINER，明確套用和 RLS 相同的規則：
--   - 動態看不看得到：每則呼叫一次 private.can_view_post（看不到的動態照舊回一列空的）
--   - 互相封鎖的人：先算出一次封鎖名單，反應、留言、留言愛心都排除
--   - 刪掉的留言不算
--   - 顯示名字：留言看得到就代表作者在看得到的動態上留過言，private.can_see_identity 必為真，
--     所以直接讀 user_identities（和原本 RLS 下的結果相同）
-- 回傳欄位與簽名不變，前端不用改。

create or replace function public.post_social(p_post_ids uuid[])
returns table (
  post_id uuid,
  reactions jsonb,
  comment_count integer,
  latest_comment jsonb,
  reactor_count integer,
  preview_comments jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select auth.uid()) as uid
  ),
  blocked as (
    select b.blocked_user_id as user_id from public.blocks b where b.user_id = (select uid from me)
    union
    select b.user_id from public.blocks b where b.blocked_user_id = (select uid from me)
  ),
  ids as (
    select t.pid, t.ord, private.can_view_post((select uid from me), t.pid) as visible
    from unnest(p_post_ids[1:50]) with ordinality as t(pid, ord)
  )
  select
    ids.pid,
    coalesce((
      select jsonb_agg(
        jsonb_build_object('kind', x.kind, 'count', x.n, 'mine', x.mine)
        order by x.n desc, x.first_at
      )
      from (
        select r.kind, count(*)::int as n, bool_or(r.user_id = (select uid from me)) as mine, min(r.created_at) as first_at
        from public.reactions r
        where ids.visible
          and r.post_id = ids.pid
          and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
        group by r.kind
      ) x
    ), '[]'::jsonb),
    (
      select count(*)::int
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
    ),
    (
      select jsonb_build_object('id', c.id, 'user_id', c.user_id, 'text', c.text, 'created_at', c.created_at)
      from public.comments c
      where ids.visible
        and c.post_id = ids.pid
        and c.deleted_at is null
        and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
      order by c.created_at desc, c.id desc
      limit 1
    ),
    (
      select count(distinct r.user_id)::int
      from public.reactions r
      where ids.visible
        and r.post_id = ids.pid
        and not exists (select 1 from blocked bl where bl.user_id = r.user_id)
    ),
    coalesce((
      with cs as (
        select c.id, c.user_id, c.text, c.created_at,
          (
            select count(*)::int
            from public.comment_reactions cr
            where cr.comment_id = c.id
              and not exists (select 1 from blocked bl where bl.user_id = cr.user_id)
          ) as hearts,
          row_number() over (order by c.created_at desc, c.id desc) as recency
        from public.comments c
        where ids.visible
          and c.post_id = ids.pid
          and c.deleted_at is null
          and not exists (select 1 from blocked bl where bl.user_id = c.user_id)
      ),
      top as (
        select cs.id from cs
        where cs.recency > 1 and cs.hearts >= 2
        order by cs.hearts desc, cs.created_at desc, cs.id desc
        limit 1
      ),
      picked as (
        select cs.* from cs
        where cs.recency = 1
          or cs.id = (select top.id from top)
          or (cs.recency = 2 and not exists (select 1 from top))
      )
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'text', p.text,
          'created_at', p.created_at,
          'hearts', p.hearts,
          'level', case
            when p.user_id is null then 'gone'
            when p.user_id = (select uid from me) then 'self'
            when i.display_name is not null then 'named'
            else 'anonymous'
          end,
          'display_name', i.display_name
        )
        order by p.created_at, p.id
      )
      from picked p
      left join public.user_identities i on i.user_id = p.user_id
    ), '[]'::jsonb)
  from ids
  order by ids.ord;
$$;
revoke execute on function public.post_social(uuid[]) from public, anon, service_role;
grant execute on function public.post_social(uuid[]) to authenticated;
