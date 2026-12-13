-- 2-52 後台的門檻面板：18 第三節 L1、L2 每個門檻目前的次數（14 第二、四節）
-- 只回全站的次數，不回菜名、紀錄、使用者；沒有分組，所以沒有「少於 5 人」的分組要藏。
-- 「紀錄」＝已發佈、沒有刪除、作者還在。週是台灣日曆的每 7 天一段，最後一段含今天。
create function public.admin_get_gates(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  -- 最近 28 天的第一天
  v_from date := v_today - 27;
  v_from_at timestamptz := v_from::timestamp at time zone 'Asia/Taipei';
  -- 傳到第二代＝原作（第一代）被接著做過幾手
  v_hops constant integer := 1;
begin
  perform private.assert_admin(p_admin);
  return (
    with recursive live as (
      select c.id, c.user_id, c.version_id, c.published_at
      from public.cooks c
      where c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
    ),
    weeks as (
      select n,
             v_from + n * 7 as starts_on,
             (v_from + n * 7)::timestamp at time zone 'Asia/Taipei' as start_at,
             (v_from + n * 7 + 7)::timestamp at time zone 'Asia/Taipei' as end_at
      from generate_series(0, 3) as n
    ),
    dish_authors as (
      select v.dish_id, count(distinct l.user_id) as authors
      from live l join public.versions v on v.id = l.version_id
      where v.dish_id is not null
      group by v.dish_id
    ),
    -- 族譜是版本的樹：版本接著某個版本。刪掉的中間節點還在（血緣不斷），所以包含刪除與墓碑
    edges as (
      select c.version_id as child, src.version_id as parent,
             c.deleted_at is null and c.purged_at is null and c.user_id is not null as is_live
      from public.cook_sources s
      join public.cooks c on c.id = s.cook_id and c.status = 'published'
      join public.cooks src on src.id = s.source_cook_id
      where s.kind = 'continue'
    ),
    walk as (
      select e.parent as ancestor, 1 as hops from edges e where e.is_live
      union
      select e.parent, w.hops + 1 from walk w join edges e on e.child = w.ancestor where w.hops < 100
    )
    select jsonb_build_object(
      'active_users', (select count(distinct l.user_id) from live l where l.published_at >= v_from_at),
      'weekly_cooks', (
        select jsonb_agg(jsonb_build_object(
          'starts_on', w.starts_on,
          'cooks', (select count(*) from live l where l.published_at >= w.start_at and l.published_at < w.end_at)
        ) order by w.n)
        from weeks w
      ),
      'total_cooks', (select count(*) from live),
      'dishes_by_2', (select count(*) from dish_authors d where d.authors >= 2),
      'dishes_by_3', (select count(*) from dish_authors d where d.authors >= 3),
      'continue_cooks', (
        select count(*) from public.cook_sources s join live l on l.id = s.cook_id where s.kind = 'continue'
      ),
      -- 一條以起頭的原作算：一道原作被很多人接著做只算一條
      'second_gen_chains', (
        select count(distinct w.ancestor) from walk w
        where w.hops >= v_hops and not exists (select 1 from edges e where e.child = w.ancestor)
      )
    )
  );
end;
$$;

revoke execute on function public.admin_get_gates(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_gates(uuid) to service_role;
