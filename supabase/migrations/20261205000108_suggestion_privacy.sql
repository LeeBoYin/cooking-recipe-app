-- 2-28 「可能認識的人」更準，也可以選擇不參與（02 I；05 UserSettings；16 第五節）
--   1. user_settings 多兩個開關（預設都開，現有帳號行為不變）：
--      suggest_me        讓朋友的朋友在「可能認識的人」找到我（也決定別人能不能從歡迎卡片、個人小卡直接送好友邀請給我）
--      show_suggestions  顯示「可能認識的人」給我（好友區塊的清單、歡迎卡片上的「加好友」提示）
--   2. friend_suggestions：至少 2 位共同好友才列出；自己關掉「顯示」就回空；對方關掉「找到我」就不列
--   3. send_friend_request：對方關掉「找到我」時什麼都不做，畫面照常顯示「已送出」（和被刪除邀請一樣，不讓人知道被擋）；
--      好友代號與好友連結不受影響
--   4. feed_page：歡迎卡片的 relation 多一個 unavailable（任一方關掉就不顯示「你也認識他嗎？／加好友」）
--   5. 動態的排序預設改成 'time'（照時間）：只改欄位的預設值與 feed_page 找不到設定時的備用值，
--      已經有的帳號維持他們現在存的值，不動現有資料

alter table public.user_settings
  add column suggest_me boolean not null default true,
  add column show_suggestions boolean not null default true;

grant update (suggest_me, show_suggestions) on public.user_settings to authenticated;

-- 新帳號的動態排序預設照時間；舊帳號的值不動
alter table public.user_settings alter column feed_order set default 'time';

---------------------------------------------------------------------------
-- 2. 可能認識的人
---------------------------------------------------------------------------

create or replace function public.friend_suggestions()
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
begin
  -- 自己不想看
  if not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = v_user), true) then
    return;
  end if;

  return query
  with pairs as (
    select mf.friend_id as mutual_id,
           case when f.user_low_id = mf.friend_id then f.user_high_id else f.user_low_id end as cand_id
    from private.friend_ids(v_user) mf(friend_id)
    join public.friendships f
      on f.status = 'accepted' and mf.friend_id in (f.user_low_id, f.user_high_id)
  ),
  cand as (
    select p.cand_id, p.mutual_id, mi.display_name as mutual_name
    from pairs p
    join public.user_identities mi on mi.user_id = p.mutual_id
    where p.cand_id <> v_user
      and not exists (
        select 1 from public.friendships f
        where f.user_low_id = least(v_user, p.cand_id) and f.user_high_id = greatest(v_user, p.cand_id)
      )
      and not private.is_blocked(v_user, p.cand_id)
      and not exists (
        select 1 from public.friend_suggestion_dismissals d
        where d.user_id = v_user and d.dismissed_user_id = p.cand_id
      )
      and not exists (
        select 1 from public.friend_request_declines d
        where d.requester_id = v_user and d.target_id = p.cand_id and d.declined_at > now() - interval '30 days'
      )
      and exists (select 1 from public.user_profiles up where up.user_id = p.cand_id and up.status = 'active')
      -- 對方不想被列進別人的「可能認識的人」
      and coalesce((select s.suggest_me from public.user_settings s where s.user_id = p.cand_id), true)
  ),
  grouped as (
    select c.cand_id,
           count(*) as n,
           (array_agg(c.mutual_name order by c.mutual_name, c.mutual_id))[1:2] as names
    from cand c
    group by c.cand_id
    -- 至少 2 位共同好友：只有 1 位時，多半只是「某位朋友認識很多人」
    having count(*) >= 2
  )
  select g.cand_id, ci.display_name, g.names, g.n > 2
  from grouped g
  join public.user_identities ci on ci.user_id = g.cand_id
  order by g.n desc, g.cand_id
  limit 10;
end;
$$;

---------------------------------------------------------------------------
-- 3. 直接送好友邀請：對方不想被找到時什麼都不做
---------------------------------------------------------------------------

create or replace function public.send_friend_request(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_status text;
  v_requested_by uuid;
begin
  if p_user_id = v_user then
    return 'self';
  end if;
  if p_user_id is null
     or private.is_blocked(v_user, p_user_id)
     or not exists (select 1 from public.user_profiles p where p.user_id = p_user_id and p.status = 'active') then
    return 'invalid';
  end if;

  select f.status, f.requested_by into v_status, v_requested_by from public.friendships f
    where f.user_low_id = least(v_user, p_user_id) and f.user_high_id = greatest(v_user, p_user_id);
  -- 已經是好友、已經送出過、對方已經邀請過我：照共用的流程
  if v_status = 'accepted' or (v_status = 'pending' and v_requested_by is distinct from v_user) then
    return private.request_friend(v_user, p_user_id, 'suggestion');
  elsif v_status = 'pending' then
    return 'already_requested';
  end if;

  if not private.is_friend_of_friend(v_user, p_user_id) then
    return 'invalid';
  end if;
  -- 對方不想透過「可能認識的人」被加：照常回「已送出」，不讓人知道被擋
  if not coalesce((select s.suggest_me from public.user_settings s where s.user_id = p_user_id), true) then
    return 'requested';
  end if;
  if exists (
    select 1 from public.friend_request_declines d
    where d.requester_id = v_user and d.target_id = p_user_id and d.declined_at > now() - interval '30 days'
  ) then
    return 'requested';
  end if;
  if (select count(*) from public.friendships f where f.requested_by = v_user and f.status = 'pending') >= 20 then
    return 'too_many_pending';
  end if;
  return private.request_friend(v_user, p_user_id, 'suggestion');
end;
$$;

---------------------------------------------------------------------------
-- 4. feed_page：歡迎卡片的 relation 多一個 unavailable
---------------------------------------------------------------------------

create or replace function public.feed_page(
  p_before_published_at timestamptz default null,
  p_before_id uuid default null,
  p_limit integer default 20
)
returns table (
  post_id uuid,
  kind text,
  author_id uuid,
  author_name text,
  published_at timestamptz,
  has_more boolean,
  cook jsonb,
  wish jsonb,
  member_joined jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_order text := coalesce((select s.feed_order from public.user_settings s where s.user_id = v_user), 'time');
begin
  if (p_before_published_at is null) <> (p_before_id is null) then
    raise exception 'invalid_cursor' using errcode = '22023';
  end if;

  return query
  with unmuted as materialized (
    select f.friend_id
    from private.friend_ids(v_user) f(friend_id)
    where not exists (
      select 1 from public.friend_preferences fp
      where fp.user_id = v_user and fp.friend_id = f.friend_id and fp.mute_feed
    )
  ),
  muted as materialized (
    select fp.friend_id from public.friend_preferences fp where fp.user_id = v_user and fp.mute_feed
  ),
  -- 候選：自己的動態（紀錄含只有自己看的；想做只有分享出去的）、不看動態以外的朋友作為作者或場地的動態
  cand as materialized (
    select p.id, p.kind, p.author_id, p.published_at, p.dish_id
    from public.posts p
    where p.deleted_at is null
      and (p_before_published_at is null or (p.published_at, p.id) < (p_before_published_at, p_before_id))
      and (
        (p.author_id = v_user and (p.kind = 'cook' or p.visibility = 'friends'))
        or (
          p.visibility = 'friends'
          and p.author_id is distinct from v_user
          and not exists (select 1 from muted m where m.friend_id = p.author_id)
          and (
            p.author_id in (select friend_id from unmuted)
            or p.venue_user_id in (select friend_id from unmuted)
            or p.venue_user_id = v_user
          )
        )
      )
    order by p.published_at desc, p.id desc
  ),
  visible as materialized (
    select c.*
    from cand c
    where private.can_view_post(v_user, c.id)
    order by c.published_at desc, c.id desc
    limit v_limit + 1
  ),
  page as materialized (
    select v.*, (row_number() over (order by v.published_at desc, v.id desc)) > v_limit as is_extra
    from visible v
  ),
  -- 和我有關：同一道菜（我做過或想做）、參考了同一個祖先
  my_dishes as (
    select vv.dish_id from public.versions vv where vv.user_id = v_user and vv.dish_id is not null
    union
    select w.dish_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.dish_id is not null
  ),
  my_ancestors as (
    select cs.ancestor_id
    from public.cook_sources cs join public.cooks c on c.id = cs.cook_id
    where c.user_id = v_user and cs.ancestor_id is not null and c.deleted_at is null
    union
    select w.ancestor_id from public.wishes w where w.user_id = v_user and w.deleted_at is null and w.ancestor_id is not null
  ),
  ranked as (
    select
      pg.id, pg.kind, pg.author_id, pg.published_at, pg.is_extra,
      -- 照時間：下面三個排序鍵都是固定值，只剩 published_at desc, id desc
      case when v_order = 'related' then (pg.published_at at time zone 'Asia/Taipei')::date end as day,
      -- 同一個人同一天連發：第三筆起往下排
      v_order = 'related' and (row_number() over (
        partition by pg.author_id, (pg.published_at at time zone 'Asia/Taipei')::date
        order by pg.published_at, pg.id
      )) > 2 as demoted,
      v_order = 'related' and pg.author_id is distinct from v_user and (
        pg.dish_id in (select md.dish_id from my_dishes md)
        or exists (
          select 1 from public.cook_sources cs
          where pg.kind = 'cook' and cs.cook_id = pg.id and cs.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
        or exists (
          select 1 from public.wishes w
          where pg.kind = 'wish' and w.id = pg.id and w.ancestor_id in (select ma.ancestor_id from my_ancestors ma)
        )
      ) as related
    from page pg
    where not pg.is_extra
  )
  select
    r.id,
    r.kind,
    r.author_id,
    i.display_name,
    r.published_at,
    exists (select 1 from page x where x.is_extra),
    case when r.kind = 'cook' then (
      select jsonb_build_object(
        'title', c.title,
        'subtitle', c.subtitle,
        'body', c.body,
        'cooked_on', c.cooked_on,
        'visibility', c.visibility,
        'from_wish', c.wish_id is not null and (
          c.user_id = v_user
          or exists (
            select 1 from public.posts wp
            where wp.id = c.wish_id and wp.kind = 'wish' and wp.deleted_at is null and private.can_view_post(v_user, wp.id)
          )
        ),
        'photos', coalesce((
          select jsonb_agg(jsonb_build_object('thumb_path', ph.thumb_path, 'feed_path', ph.feed_path) order by ph.sort_order)
          from public.photos ph where ph.owner_type = 'cook' and ph.owner_id = c.id
        ), '[]'::jsonb)
      )
      from public.cooks c where c.id = r.id
    ) end,
    -- 想做：菜名、動態的話、祖先、做出來的紀錄（看得到才給）。備註不給
    case when r.kind = 'wish' then (
      select jsonb_build_object(
        'title', w.title,
        'share_text', w.share_text,
        'ancestor', case when a.id is null then null else to_jsonb(a) end,
        'cooked_cook_id', case when private.can_view_cook(v_user, w.cooked_cook_id) then w.cooked_cook_id end,
        'cooked_title', case when private.can_view_cook(v_user, w.cooked_cook_id) then ck.title end
      )
      from public.wishes w
      left join public.ancestors a on a.id = w.ancestor_id
      left join public.cooks ck on ck.id = w.cooked_cook_id
      where w.id = r.id
    ) end,
    -- 歡迎卡片：邀請者，以及看的人和新朋友的關係（還不是好友時卡片上多一個「加好友」）
    case when r.kind = 'member_joined' then (
      select jsonb_build_object(
        'inviter_id', mp.venue_user_id,
        'inviter_name', ii.display_name,
        'relation', case
          when r.author_id = v_user then 'self'
          when private.is_friend(v_user, r.author_id) then 'friend'
          else coalesce((
            select case when f.requested_by = v_user then 'pending_sent' else 'pending_received' end
            from public.friendships f
            where f.user_low_id = least(v_user, r.author_id) and f.user_high_id = greatest(v_user, r.author_id)
          ), case
            -- 任一方不想透過「可能認識」加好友：不顯示「你也認識他嗎？／加好友」
            when not coalesce((select s.show_suggestions from public.user_settings s where s.user_id = v_user), true)
              or not coalesce((select s.suggest_me from public.user_settings s where s.user_id = r.author_id), true)
              then 'unavailable'
            else 'none'
          end)
        end
      )
      from public.posts mp
      left join public.user_identities ii on ii.user_id = mp.venue_user_id
      where mp.id = r.id
    ) end
  from ranked r
  left join public.user_identities i on i.user_id = r.author_id
  order by r.day desc, r.demoted, r.related desc, r.published_at desc, r.id desc;
end;
$$;

grant execute on function public.feed_page(timestamptz, uuid, integer) to authenticated;
