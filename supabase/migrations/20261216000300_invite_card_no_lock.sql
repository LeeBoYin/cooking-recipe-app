-- 邀請卡片：沒有變化時不鎖設定列（2-79）。
-- 原本 invite_card() 每次呼叫都先 `select … for update` 鎖住自己的 user_settings，再算要不要出現。
-- 絕大多數呼叫狀態都沒變（照樣顯示或照樣不顯示），卻要等鎖：開 App 時 BootPrefetch 和動態會同時呼叫，
-- 任何同時在改這一列的（其他卡片、設定）都要排隊。正式站 555 次平均 235 ms、最慢 5.9 秒，標準差 600 ms。
-- 改成先不鎖、算一次；算出來和存的一樣就直接回。只有要開始新的一次、到期收起、額滿收起這些真的要寫的時候，
-- 才鎖住重新讀、重新算、寫入（兩個裝置同時打開時第二個會讀到第一個寫的，不會重複算次數）。
-- 對外的函式名稱、參數、回傳的內容都不變，前端不用改。

-- 依目前狀態算出新狀態與回給 App 的內容（不讀不寫 user_settings）。
-- 回 { state, show, remaining, started }，state 是要存回 user_settings.invite_card 的 jsonb。
create function private.invite_card_next(p_user uuid, p_state jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer := (p_state->>'appearances')::integer;
  v_shown timestamptz := (p_state->>'shownAt')::timestamptz;
  v_closed timestamptz := (p_state->>'closedAt')::timestamptz;
  v_remaining integer;
  v_full boolean;
  v_started text;
begin
  -- 名額（和 create_invite 同一個算法）與全站人數上限
  v_remaining := greatest((select c.invite_quota from public.app_config c) - private.invite_quota_used(p_user), 0);
  v_full := (select count(*) from public.user_profiles)
    + (select count(*) from public.invites i where i.status = 'pending' and i.expires_at > now())
    >= (select c.max_users from public.app_config c);

  -- 出現滿 7 天算自己收起，收起的時間是第 7 天（不是現在發現的時候），隔 30 天從那時起算
  if v_shown is not null and v_shown <= now() - interval '7 days' then
    v_closed := v_shown + interval '7 days';
    v_shown := null;
  end if;

  if v_remaining = 0 or v_full then
    if v_shown is not null then
      v_closed := now();
      v_shown := null;
    end if;
  elsif v_shown is null then
    if v_count = 0 then
      if exists (select 1 from public.cooks c
                  where c.user_id = p_user and c.status = 'published' and c.deleted_at is null) then
        v_started := 'first';
      end if;
    elsif v_count < 3
      and v_closed <= now() - interval '30 days'
      and not exists (select 1 from public.invites i
                       where i.invited_by = p_user and i.counts_toward_quota
                         and i.created_at > now() - interval '30 days')
      and exists (select 1 from public.cooks c
                   where c.user_id = p_user and c.status = 'published' and c.deleted_at is null
                     and c.published_at > now() - interval '24 hours') then
      v_started := 'again';
    end if;
    if v_started is not null then
      v_count := v_count + 1;
      v_shown := now();
    end if;
  end if;

  return jsonb_build_object(
    'state', jsonb_strip_nulls(jsonb_build_object(
      'schemaVersion', 1, 'appearances', v_count, 'shownAt', v_shown, 'closedAt', v_closed)),
    'show', v_shown is not null,
    'remaining', v_remaining,
    'started', v_started);
end;
$$;

revoke execute on function private.invite_card_next(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function public.invite_card()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := private.require_active_user();
  v_state jsonb;
  v_next jsonb;
begin
  -- 先不鎖：大多數時候狀態不會變，直接回
  select s.invite_card into v_state from public.user_settings s where s.user_id = v_uid;
  if not found then
    return jsonb_build_object('show', false, 'remaining', 0, 'started', null);
  end if;
  v_next := private.invite_card_next(v_uid, v_state);
  -- 時間比的是時間本身，不比字串（存的時候的時區格式可能不同）
  if (v_next->'state'->>'appearances')::integer = (v_state->>'appearances')::integer
     and (v_next->'state'->>'shownAt')::timestamptz is not distinct from (v_state->>'shownAt')::timestamptz
     and (v_next->'state'->>'closedAt')::timestamptz is not distinct from (v_state->>'closedAt')::timestamptz then
    return v_next - 'state';
  end if;

  -- 要寫：鎖住這一列重新讀、重新算（兩個裝置同時打開時只算一次）
  select s.invite_card into v_state from public.user_settings s where s.user_id = v_uid for update;
  v_next := private.invite_card_next(v_uid, v_state);
  update public.user_settings s
     set invite_card = v_next->'state'
   where s.user_id = v_uid
     and s.invite_card is distinct from v_next->'state';

  return v_next - 'state';
end;
$$;
