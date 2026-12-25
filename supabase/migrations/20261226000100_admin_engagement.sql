-- 2-154 後台的使用者與社群數據（14 第四節〈社群與參與〉）：活躍、參與、社群規模、互動、留存，打開時現算。
-- 只回全站的人數與次數：不回使用者、分析 ID、菜名、紀錄。
-- 日與週都是台灣日曆；「最近 28 天」含今天，和開工門檻的「最近四週」同一段。

-- 活躍只看「打開 App」，事件表裡大部分是別的事件：只替它建索引
create index product_events_app_open on public.product_events (at) include (analytics_id, installed) where name = 'app.open';

create function public.admin_get_engagement(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  -- 圖畫 12 週；往前多讀 27 天，第一天的 MAU 才算得完整
  v_from date := v_today - 83;
  v_read_from date := v_today - 83 - 27;
  v_month date := v_today - 27;
  v_month_at timestamptz := v_month::timestamp at time zone 'Asia/Taipei';
  -- 從哪一天開始有「打開 App」的紀錄：更早的日子是不知道，不是 0
  v_first date := (select (min(e.at) at time zone 'Asia/Taipei')::date from public.product_events e where e.name = 'app.open');
begin
  perform private.assert_admin(p_admin);
  return (
    with opens as materialized (
      -- 一人一天一列。分析 ID 只在這裡對回使用者，用來和紀錄、好友一起算人數；不回傳
      select a.user_id, (e.at at time zone 'Asia/Taipei')::date as day, bool_or(e.installed) as installed
      from public.product_events e
      join public.analytics_identities a on a.analytics_id = e.analytics_id
      where e.name = 'app.open' and e.at >= v_read_from::timestamp at time zone 'Asia/Taipei'
      group by 1, 2
    ),
    -- 每次打開讓這個人在往後 7 天、28 天都算活躍，到他下一次打開為止：同一天一個人只會落在一段裡，不用去重
    spans as materialized (
      select o.user_id, o.day,
             least(o.day + 7, lead(o.day) over w) as week_end,
             least(o.day + 28, lead(o.day) over w) as month_end
      from opens o
      window w as (partition by o.user_id order by o.day)
    ),
    daily as (
      select d.day,
             count(*) filter (where s.day = d.day) as dau,
             count(*) filter (where s.week_end > d.day) as wau,
             count(s.user_id) as mau
      from (select v_from + n as day from generate_series(0, 83) n) d
      left join spans s on s.day <= d.day and s.month_end > d.day
      where d.day >= v_first
      group by d.day
    ),
    members as (
      select p.user_id, (p.created_at at time zone 'Asia/Taipei')::date as joined
      from public.user_profiles p
    ),
    friends as (
      select m.user_id, count(f.user_id) as n
      from members m
      left join (
        select user_low_id as user_id from public.friendships where status = 'accepted'
        union all
        select user_high_id from public.friendships where status = 'accepted'
      ) f on f.user_id = m.user_id
      group by m.user_id
    ),
    live_cooks as (
      select c.id, c.user_id, c.visibility, c.published_at,
             exists (select 1 from public.cook_sources s where s.cook_id = c.id and s.kind = 'continue') as continued
      from public.cooks c
      where c.status = 'published' and c.deleted_at is null and c.purged_at is null and c.user_id is not null
        and c.published_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    -- 對別人的動態或在留言裡回應：反應、留言、留言的愛心
    responses as (
      select r.user_id, r.post_id, 'reaction' as kind, r.created_at from public.reactions r
        where r.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
      union all
      select c.user_id, c.post_id, 'comment', c.created_at from public.comments c
        where c.deleted_at is null and c.user_id is not null and c.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
      union all
      select h.user_id, null, 'reaction', h.created_at from public.comment_reactions h
        where h.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    recent_wishes as (
      select w.user_id, w.shared_to_feed, w.created_at from public.wishes w
      where w.deleted_at is null and w.created_at >= v_from::timestamp at time zone 'Asia/Taipei'
    ),
    -- 最近 28 天打開過 App 的人，各做過什麼
    active as (
      select o.user_id, max(o.day) as last_day, count(*) as days, bool_or(o.installed) as installed,
             o.user_id in (select s.user_id from public.push_subscriptions s) as push,
             o.user_id in (select f.user_id from friends f where f.n > 0) as has_friend,
             o.user_id in (select i.invited_by from public.invites i where i.counts_toward_quota and i.invited_by is not null) as invited,
             o.user_id in (select c.user_id from live_cooks c where c.published_at >= v_month_at) as cooked,
             o.user_id in (select c.user_id from live_cooks c where c.published_at >= v_month_at and c.continued) as continued,
             o.user_id in (select w.user_id from recent_wishes w where w.created_at >= v_month_at) as wished,
             o.user_id in (select w.user_id from recent_wishes w where w.created_at >= v_month_at and w.shared_to_feed) as wish_shared,
             o.user_id in (select r.user_id from responses r where r.created_at >= v_month_at) as responded
      from opens o join members m on m.user_id = o.user_id
      where o.day between v_month and v_today
      group by o.user_id
    ),
    -- 12 週，每 7 天一段，最後一段含今天（和開工門檻同一種切法）
    weeks as (
      select v_from + n * 7 as starts_on,
             (v_from + n * 7)::timestamp at time zone 'Asia/Taipei' as start_at,
             (v_from + n * 7 + 7)::timestamp at time zone 'Asia/Taipei' as end_at
      from generate_series(0, 11) n
    ),
    -- 朋友看得到的紀錄：別人回應了幾次（自己的不算）
    shared as (
      select c.id, count(r.user_id) as n
      from live_cooks c
      left join responses r on r.post_id = c.id and r.user_id <> c.user_id
      where c.visibility = 'friends' and c.published_at >= v_month_at
      group by c.id
    ),
    -- 註冊後第 n 週（第 0 週是註冊那 7 天）還有沒有打開。只算那一週已經過完、而且整週都有打開紀錄的人
    kept as (
      select k.n, count(*) as eligible, count(b.user_id) as returned
      from generate_series(1, 8) k(n)
      join members m on m.joined + k.n * 7 + 6 < v_today and m.joined + k.n * 7 >= greatest(v_first, v_read_from)
      left join (select distinct o.user_id, (o.day - m2.joined) / 7 as n from opens o join members m2 on m2.user_id = o.user_id where o.day >= m2.joined) b
        on b.user_id = m.user_id and b.n = k.n
      group by k.n
    )
    select jsonb_build_object(
      'today', v_today,
      'first_open_on', v_first,
      'users', (select count(*) from members),
      -- 紀錄還沒滿 7 天、28 天時，那一天的 WAU、MAU 不完整，回空的
      'daily', coalesce((
        select jsonb_agg(jsonb_build_object(
          'day', d.day, 'dau', d.dau,
          'wau', case when d.day - 6 >= v_first then d.wau end,
          'mau', case when d.day - 27 >= v_first then d.mau end
        ) order by d.day) from daily d
      ), '[]'::jsonb),
      'active', (
        select jsonb_build_object(
          'today', count(*) filter (where a.last_day = v_today),
          'week', count(*) filter (where a.last_day > v_today - 7),
          'month', count(*),
          'installed', count(*) filter (where a.installed),
          'push', count(*) filter (where a.push),
          'has_friend', count(*) filter (where a.has_friend),
          'invited', count(*) filter (where a.invited),
          'cooked', count(*) filter (where a.cooked),
          'continued', count(*) filter (where a.continued),
          'wished', count(*) filter (where a.wished),
          'responded', count(*) filter (where a.responded),
          -- 三種參與方式，一個人只算一種
          'sharers', count(*) filter (where a.cooked or a.wish_shared),
          'responders', count(*) filter (where a.responded and not (a.cooked or a.wish_shared)),
          -- 28 天內有幾天打開
          'days', jsonb_build_array(
            count(*) filter (where a.days = 1),
            count(*) filter (where a.days between 2 and 3),
            count(*) filter (where a.days between 4 and 7),
            count(*) filter (where a.days between 8 and 14),
            count(*) filter (where a.days >= 15)
          ),
          'open_days', coalesce(sum(a.days), 0)
        ) from active a
      ),
      'friends', (
        select jsonb_build_object(
          'average', coalesce(round(avg(f.n), 1), 0),
          'median', coalesce(percentile_cont(0.5) within group (order by f.n), 0),
          'buckets', jsonb_build_array(
            count(*) filter (where f.n = 0),
            count(*) filter (where f.n = 1),
            count(*) filter (where f.n = 2),
            count(*) filter (where f.n between 3 and 5),
            count(*) filter (where f.n between 6 and 10),
            count(*) filter (where f.n between 11 and 20),
            count(*) filter (where f.n > 20)
          )
        ) from friends f
      ),
      'friendships', (select count(*) from public.friendships f where f.status = 'accepted'),
      -- 使用者自己發的邀請連結（管理員從後台發的不算）
      'invites', (
        select jsonb_build_object('created', count(*), 'accepted', count(*) filter (where i.status = 'accepted'))
        from public.invites i where i.counts_toward_quota and i.invited_by is not null
      ),
      'shared_cooks', (
        select jsonb_build_object('count', count(*), 'answered', count(*) filter (where s.n > 0), 'responses', coalesce(sum(s.n), 0))
        from shared s
      ),
      'weekly', (
        select jsonb_agg(jsonb_build_object(
          'starts_on', w.starts_on,
          'cooks', (select count(*) from live_cooks c where c.published_at >= w.start_at and c.published_at < w.end_at),
          'wishes', (select count(*) from recent_wishes x where x.created_at >= w.start_at and x.created_at < w.end_at),
          'reactions', (select count(*) from responses r where r.kind = 'reaction' and r.created_at >= w.start_at and r.created_at < w.end_at),
          'comments', (select count(*) from responses r where r.kind = 'comment' and r.created_at >= w.start_at and r.created_at < w.end_at),
          'friendships', (select count(*) from public.friendships f where f.status = 'accepted' and f.accepted_at >= w.start_at and f.accepted_at < w.end_at),
          'users', (select count(*) from members m where m.joined < w.starts_on + 7)
        ) order by w.starts_on) from weeks w
      ),
      -- 不到 5 個人時不回
      'retention', coalesce((
        select jsonb_agg(jsonb_build_object('week', k.n, 'eligible', k.eligible, 'returned', k.returned) order by k.n)
        from kept k where k.eligible >= 5
      ), '[]'::jsonb)
    )
  );
end;
$$;

revoke execute on function public.admin_get_engagement(uuid) from public, anon, authenticated;
grant execute on function public.admin_get_engagement(uuid) to service_role;
