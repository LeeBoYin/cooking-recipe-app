-- 出事時推播給管理員（2-81，L0 架構健檢第 8 項）。
-- 錯誤紀錄、排程失敗、備份、資料對不上，原本只在後台或 Supabase 看得到，要有人去看才知道。
-- 每天台灣早上 8 點檢查一次，有狀況就給每位啟用中的系統管理員一則通知（會推播），點了去後台總覽；總覽也列出現在的狀況。
--   errors_spike         24 小時內 critical（排程以外）≥ 30 筆，而且是前 7 天每天平均的 3 倍以上（部署時的載入失敗平常一天 0～22 筆）
--   new_critical         24 小時內出現前 30 天沒出現過的 critical 種類（排程以外）
--   cron_failed          24 小時內有排程失敗（pg_cron 的執行紀錄，或 source = cron 的 critical，包含 GitHub Actions 每週的工作）
--   maintenance_missing  每天的維護超過 26 小時沒有成功的紀錄
--   weekly_missing       每週的喚醒超過 8 天沒有成功的紀錄（從來沒跑過的環境不算）
--   backup_stale         Mac 上的每天備份超過 2 天沒有成功的紀錄（備份程式更新後才會回報；從來沒回報過不算）
--   data_mismatch        資料一致性檢查有一項不是 0（private.data_invariants）

---------------------------------------------------------------------------
-- 1. 資料一致性：每一項都應該是 0。動態（posts）是紀錄與想做的副本，由觸發程序同步
---------------------------------------------------------------------------
create function private.data_invariants()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    -- 已發佈、沒被清除的紀錄沒有動態
    'cook_without_post', (
      select count(*) from public.cooks c
      where c.status = 'published' and c.purged_at is null
        and not exists (select 1 from public.posts p where p.id = c.id)),
    -- 紀錄的動態和紀錄對不上（作者、場地、可見範圍、菜、發佈時間、刪除時間）
    'cook_post_mismatch', (
      select count(*) from public.posts p
      join public.cooks c on c.id = p.id
      join public.versions v on v.id = c.version_id
      where p.kind = 'cook'
        and (p.author_id, p.venue_user_id, p.visibility, p.dish_id, p.published_at, p.deleted_at)
          is distinct from (c.user_id, v.venue_user_id, c.visibility, v.dish_id, c.published_at, c.deleted_at)),
    -- 動態指向不存在（或已經不該有動態）的紀錄、想做
    'post_without_source', (
      select count(*) from public.posts p
      where (p.kind = 'cook' and not exists (
              select 1 from public.cooks c where c.id = p.id and c.status = 'published' and c.purged_at is null))
         or (p.kind = 'wish' and not exists (select 1 from public.wishes w where w.id = p.id))),
    -- 分享到動態的想做沒有動態，或對不上
    'wish_post_mismatch', (
      select count(*) from public.wishes w
      left join public.posts p on p.id = w.id
      where w.shared_to_feed
        and (p.id is null
          or (p.author_id, p.visibility, p.dish_id, p.deleted_at)
             is distinct from (w.user_id, 'friends', w.dish_id, w.deleted_at))),
    -- 帳號少了設定或公開身分
    'user_missing_rows', (
      select count(*) from public.user_profiles u
      where not exists (select 1 from public.user_settings s where s.user_id = u.user_id)
         or not exists (select 1 from public.user_identities i where i.user_id = u.user_id)),
    -- 封鎖了還是好友
    'blocked_friends', (
      select count(*) from public.friendships f
      where f.status = 'accepted'
        and exists (select 1 from public.blocks b
                    where (b.user_id = f.user_low_id and b.blocked_user_id = f.user_high_id)
                       or (b.user_id = f.user_high_id and b.blocked_user_id = f.user_low_id)))
  );
$$;

---------------------------------------------------------------------------
-- 2. 現在有哪些狀況（代碼陣列，照上面的順序；沒有狀況是空陣列）
---------------------------------------------------------------------------
create function private.health_problems()
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_problems text[] := '{}';
  v_recent bigint;
  v_before bigint;
  v_last timestamptz;
begin
  -- critical 突然變多（排程的另外算）
  select coalesce(sum(e.count), 0) into v_recent from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron' and e.first_at > now() - interval '24 hours';
  select coalesce(sum(e.count), 0) into v_before from public.error_logs e
   where e.severity = 'critical' and e.source <> 'cron'
     and e.first_at > now() - interval '8 days' and e.first_at <= now() - interval '24 hours';
  if v_recent >= greatest(30, 3 * v_before / 7.0) then
    v_problems := v_problems || 'errors_spike'::text;
  end if;

  -- 沒見過的 critical
  if exists (
    select 1 from public.error_logs e
    where e.severity = 'critical' and e.source <> 'cron' and e.first_at > now() - interval '24 hours'
      and not exists (
        select 1 from public.error_logs o
        where o.severity = 'critical' and o.source = e.source and o.kind = e.kind
          and o.first_at > now() - interval '31 days' and o.first_at <= now() - interval '24 hours')
  ) then
    v_problems := v_problems || 'new_critical'::text;
  end if;

  -- 排程失敗
  if exists (select 1 from cron.job_run_details d
              where d.status = 'failed' and d.start_time > now() - interval '24 hours')
     or exists (select 1 from public.error_logs e
                 where e.source = 'cron' and e.severity = 'critical' and e.last_at > now() - interval '24 hours') then
    v_problems := v_problems || 'cron_failed'::text;
  end if;

  -- 每天的維護有排程卻沒成功
  if exists (select 1 from cron.job j where j.jobname = 'daily-maintenance' and j.active)
     and not exists (select 1 from public.error_logs e
                      where e.source = 'cron' and e.kind = 'daily_maintenance_ok'
                        and e.last_at > now() - interval '26 hours') then
    v_problems := v_problems || 'maintenance_missing'::text;
  end if;

  -- 每週的喚醒（GitHub Actions）
  select max(e.last_at) into v_last from public.error_logs e
   where e.source = 'cron' and e.kind = 'weekly_wake_ok';
  if v_last < now() - interval '8 days' then
    v_problems := v_problems || 'weekly_missing'::text;
  end if;

  -- Mac 上的每天備份
  select max(e.last_at) into v_last from public.error_logs e
   where e.source = 'backup' and e.kind = 'backup_ok';
  if v_last < now() - interval '2 days' then
    v_problems := v_problems || 'backup_stale'::text;
  end if;

  -- 資料一致性
  if exists (select 1 from jsonb_each_text(private.data_invariants()) x where x.value::bigint > 0) then
    v_problems := v_problems || 'data_mismatch'::text;
  end if;

  return v_problems;
end;
$$;

---------------------------------------------------------------------------
-- 3. 通知類型 system_alert：只給系統管理員，沒有開關（notify_enabled 查不到就是開著）。
--    item_count＝幾件事，alert_codes＝哪幾件（推播的文字用；App 內通知只說幾件，點了去後台總覽看）
---------------------------------------------------------------------------
alter table public.notifications add column alert_codes text[];
alter table public.notifications add constraint notifications_alert_codes_check check (
  (type = 'system_alert') = (alert_codes is not null)
  and (alert_codes is null or (
    cardinality(alert_codes) between 1 and 10
    and alert_codes <@ array['errors_spike', 'new_critical', 'cron_failed', 'maintenance_missing',
                             'weekly_missing', 'backup_stale', 'data_mismatch'])));

alter table public.notifications drop constraint notifications_type_check;
alter table public.notifications
  add constraint notifications_type_check check (type in (
    'wish_your_cook', 'continued_your_cook', 'comment', 'comment_reply', 'reaction', 'comment_reaction',
    'invitee_joined', 'friend_request', 'try_later_your_cook', 'adopted_your_cook', 'look_invite', 'feedback_reply',
    'system_alert'
  ));

---------------------------------------------------------------------------
-- 4. 每天檢查：有狀況就通知；結果也寫一筆錯誤紀錄（沒狀況是 info，有狀況是 warning，位置記代碼）
---------------------------------------------------------------------------
create function private.run_health_check()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problems text[] := private.health_problems();
begin
  if cardinality(v_problems) = 0 then
    perform private.log_error('cron', 'health_ok', 'health_check', 'info');
    return;
  end if;
  perform private.log_error('cron', 'health_alert', array_to_string(v_problems, ','), 'warning');
  insert into public.notifications (user_id, type, actor_ids, actor_count, item_count, alert_codes)
  select p.user_id, 'system_alert', '{}', 0, cardinality(v_problems), v_problems
  from public.user_profiles p
  where p.role = 'system_admin' and p.status = 'active';
end;
$$;

revoke execute on function
  private.data_invariants(),
  private.health_problems(),
  private.run_health_check()
  from public, anon, authenticated, service_role;

-- 台灣早上 8 點（每天的維護是凌晨 3 點，已經跑完）
select cron.schedule('daily-health-check', '0 0 * * *', $$select private.run_health_check()$$);

---------------------------------------------------------------------------
-- 5. 推播的資料多回 alert_codes（回傳是 jsonb，舊的推播函式忽略多的鍵）
---------------------------------------------------------------------------
create or replace function public.push_prepare(p_notification_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  n public.notifications;
  v_names text[];
  v_kind text;
  v_title text;
  v_subs jsonb;
  v_reactions text[];
begin
  select * into n from public.notifications x where x.id = p_notification_id and x.read_at is null;
  if not found then
    return null;
  end if;
  if not exists (select 1 from private.visible_notifications(n.user_id) v where v.id = n.id) then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth_secret)), '[]')
    into v_subs
  from public.push_subscriptions s where s.user_id = n.user_id;
  if jsonb_array_length(v_subs) = 0 then
    return null;
  end if;

  -- 可見範圍的判斷用「收通知的人」的身分
  perform set_config('request.jwt.claims', json_build_object('sub', n.user_id, 'role', 'authenticated')::text, true);

  select coalesce(array_agg(i.display_name order by a.ord), '{}') into v_names
  from unnest(n.actor_ids) with ordinality as a(uid, ord)
  join public.user_identities i on i.user_id = a.uid
  where not private.is_blocked(n.user_id, a.uid) and private.can_see_identity(a.uid);

  if n.post_id is not null then
    select p.kind, coalesce(ck.title, w.title) into v_kind, v_title
    from public.posts p
    left join public.cooks ck on ck.id = p.id and p.kind = 'cook'
    left join public.wishes w on w.id = p.id and p.kind = 'wish'
    where p.id = n.post_id;
  end if;

  -- 反應通知：延遲期間反應全取消了就沒東西可說，不推
  if n.type = 'reaction' and n.post_id is not null then
    v_reactions := private.notification_reaction_kinds(n.user_id, n.post_id, n.actor_ids);
    if cardinality(v_reactions) = 0 then
      return null;
    end if;
  end if;

  return jsonb_build_object(
    'type', n.type,
    'actor_names', to_jsonb(v_names),
    'actor_count', n.actor_count,
    'post_id', n.post_id,
    'post_kind', v_kind,
    'post_title', v_title,
    'target_cook_id', n.target_cook_id,
    'reaction_kinds', to_jsonb(v_reactions),
    'feedback_id', n.feedback_id,
    'alert_codes', to_jsonb(n.alert_codes),
    'subscriptions', v_subs
  );
end;
$$;

---------------------------------------------------------------------------
-- 6. 後台總覽多一欄 health_problems：現在的狀況（和每天的檢查同一個判斷）
---------------------------------------------------------------------------
create or replace function public.admin_get_overview(p_admin uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_budget jsonb := private.ai_budget_state(now());
begin
  perform private.assert_admin(p_admin);
  return jsonb_build_object(
    'registered_users', (select count(*) from public.user_profiles),
    'active_users_30d', (
      select count(*) from public.user_profiles p join auth.users u on u.id = p.user_id
      where greatest(p.last_active_at, u.last_sign_in_at) >= now() - interval '30 days'
    ),
    'pending_invites', (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now()),
    'new_feedback', (select count(*) from public.feedback f where f.status = 'new'),
    'ai_spent_usd', v_budget -> 'spent_usd',
    'ai_budget_usd', v_budget -> 'budget_usd',
    'storage_bytes', (select coalesce(sum((o.metadata ->> 'size')::bigint), 0) from storage.objects o),
    'database_bytes', pg_database_size(current_database()),
    'errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity in ('warning', 'critical')
    ),
    'critical_errors_7d', (
      select coalesce(sum(e.count), 0) from public.error_logs e
      where e.last_at >= now() - interval '7 days' and e.severity = 'critical'
    ),
    'health_problems', to_jsonb(private.health_problems())
  );
end;
$$;
