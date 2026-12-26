-- 動態的推薦小卡不重複列（2-156；02 G〈這些人你也認識嗎？〉）：動態第一頁已經有某人的歡迎卡片時，那張卡片就問了
-- 「你也認識〇〇嗎？」，小卡不再列他，換下一位補上。歡迎卡片沉到後面、或還有別人可列時照舊。
-- 只改本體，回傳不變；「我和朋友」頁與新手引導的名單不受影響。

create or replace function private.suggestion_card_people(p_user uuid)
returns table (user_id uuid, display_name text, mutual_names text[], more_mutuals boolean, mutual_ids uuid[])
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_state jsonb;
  v_closed timestamptz;
  v_welcomed uuid[];
begin
  select s.suggestion_card into v_state from public.user_settings s where s.user_id = p_user;
  if not found then
    return;
  end if;
  if not private.suggestion_card_active(v_state) and (v_state->>'appearances')::integer > 0 then
    -- 滿 7 天自己收起的，從第 7 天起算
    v_closed := coalesce((v_state->>'shownAt')::timestamptz + interval '7 days', (v_state->>'closedAt')::timestamptz);
    if (v_state->>'appearances')::integer >= 3 or v_closed > now() - interval '30 days' then
      return;
    end if;
  end if;
  if not private.has_few_friends(p_user) then
    return;
  end if;
  -- 動態第一頁（feed_page 預設 20 則）的歡迎卡片是誰的
  select coalesce(array_agg(f.author_id) filter (where f.kind = 'member_joined'), '{}') into v_welcomed
  from (
    select c.kind, c.author_id from private.feed_candidates(p_user) c
    order by c.published_at desc, c.id desc
    limit 20
  ) f;
  -- 多拿幾位，拿掉重複的之後還湊得到 3 位；順序照原本的
  return query
    select r.user_id, r.display_name, r.mutual_names, r.more_mutuals, r.mutual_ids
    from private.friend_suggestion_rows(p_user, 3 + cardinality(v_welcomed)) with ordinality
      as r(user_id, display_name, mutual_names, more_mutuals, mutual_ids, n)
    where r.user_id <> all (v_welcomed)
    order by r.n
    limit 3;
end;
$$;
