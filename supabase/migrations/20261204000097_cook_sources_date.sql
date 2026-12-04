-- 2-21 寫紀錄的參考了、用了與做的日期
-- 1. 用了：新加的只能是自己已發佈的紀錄；以前挑過的朋友的紀錄照樣保留（apply_cook_sources 只檢查新加的，publish_cook 仍會拿掉看不到的）
-- 2. 做的日期：不能晚於使用者時區的今天（多給一天的餘地，避免手機與設定的時區不同時誤擋）；
--    放在觸發器，save_cook 與 update_cook 都一起擋
-- 其餘（草稿的 wish_id 只能指向自己的想做、接著做只有草稿能改且要看得到那一筆）save_cook 與 apply_cook_sources 原本就檢查，這裡不動。

-- 參考了的清單（完整清單）。收 ancestor、uses、continue（朋友的紀錄，只有草稿能改；adopt 由發佈時產生，不接受送進來）。
-- uses 的新來源：沒有在這一筆原本的清單裡的，只能是自己已發佈、沒刪除的紀錄（原本就有的朋友的紀錄照舊，來源之後被刪掉也留著）。
-- continue 的新來源：作者看得到、已發佈、沒刪除的別人的紀錄；原本就有的照舊。
-- 已發佈的紀錄：continue、adopt 不能改（送進來的 continue 略過，也不會被拿掉）。
create or replace function private.apply_cook_sources(p_cook_id uuid, p_sources jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_status text;
  v_ids uuid[];
  v_uses uuid[];
  v_cont uuid[];
  v_new uuid;
begin
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' not in ('ancestor', 'uses', 'continue')) then
    raise exception 'source_kind_not_supported' using errcode = '22023';
  end if;
  select c.user_id, c.status into v_user, v_status from public.cooks c where c.id = p_cook_id;

  select coalesce(array_agg(distinct (x ->> 'ancestor_id')::uuid), '{}') into v_ids
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'ancestor';
  if (select count(*) from public.ancestors a where a.id = any (v_ids)) <> cardinality(v_ids) then
    raise exception 'ancestor_not_found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_uses
    from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'uses';
  if exists (select 1 from jsonb_array_elements(p_sources) x where x ->> 'kind' in ('uses', 'continue') and x ->> 'source_cook_id' is null) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
  end if;
  if cardinality(v_uses) <> (select count(distinct u) from unnest(v_uses) u) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'duplicate';
  end if;
  if cardinality(v_uses) > 5 then
    raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
  end if;
  if p_cook_id = any (v_uses) then
    raise exception 'source_invalid' using errcode = '23514', detail = 'self';
  end if;
  for v_new in
    select u from unnest(v_uses) u
    where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'uses' and s.source_cook_id = u)
  loop
    -- 新加的只收自己已發佈的紀錄（以前挑過的朋友的紀錄不在這裡檢查，照舊保留）
    if not exists (
      select 1 from public.cooks u
      where u.id = v_new and u.status = 'published'
        and u.deleted_at is null and u.purged_at is null
        and u.user_id = v_user
    ) then
      raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
    end if;
  end loop;

  -- 接著做：只有草稿能改；最多一個，不能是自己的
  if v_status = 'draft' then
    select coalesce(array_agg((x ->> 'source_cook_id')::uuid), '{}') into v_cont
      from jsonb_array_elements(p_sources) x where x ->> 'kind' = 'continue';
    if cardinality(v_cont) > 1 then
      raise exception 'source_invalid' using errcode = '23514', detail = 'too_many';
    end if;
    for v_new in
      select u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue' and s.source_cook_id = u)
    loop
      if exists (select 1 from public.cooks u where u.id = v_new and u.user_id = v_user) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'self';
      end if;
      if not exists (
        select 1 from public.cooks u
        where u.id = v_new and u.status = 'published'
          and u.deleted_at is null and u.purged_at is null
          and private.can_view_cook(v_user, u.id)
      ) then
        raise exception 'source_invalid' using errcode = '23514', detail = 'not_found';
      end if;
    end loop;
    delete from public.cook_sources s
      where s.cook_id = p_cook_id and s.kind = 'continue' and (s.source_cook_id is null or s.source_cook_id <> all (v_cont));
    insert into public.cook_sources (cook_id, kind, source_cook_id)
      select p_cook_id, 'continue', u from unnest(v_cont) u
      where not exists (select 1 from public.cook_sources s where s.cook_id = p_cook_id and s.kind = 'continue');
  end if;

  delete from public.cook_sources s
    where s.cook_id = p_cook_id and (
      (s.kind = 'ancestor' and s.ancestor_id <> all (v_ids))
      or (s.kind = 'uses' and (s.source_cook_id is null or s.source_cook_id <> all (v_uses))));
  insert into public.cook_sources (cook_id, kind, ancestor_id)
    select p_cook_id, 'ancestor', a from unnest(v_ids) a
    on conflict (cook_id, ancestor_id) do nothing;
  insert into public.cook_sources (cook_id, kind, source_cook_id)
    select p_cook_id, 'uses', u from unnest(v_uses) u
    on conflict (cook_id, source_cook_id) where kind = 'uses' do nothing;
end;
$$;

revoke execute on function private.apply_cook_sources(uuid, jsonb) from public, anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 做的日期不能是未來
---------------------------------------------------------------------------

create or replace function private.cooks_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date;
begin
  perform private.assert_text_limit('title', new.title);
  perform private.assert_text_limit('subtitle', new.subtitle);
  perform private.assert_text_limit('body', new.body);

  if new.version_id is not null and new.user_id is not null and not exists (
    select 1 from public.versions v where v.id = new.version_id and v.user_id = new.user_id
  ) then
    raise exception 'cook_version_not_owned' using errcode = '23514',
      hint = '紀錄只能接在自己的版本後面';
  end if;

  if tg_op = 'UPDATE' and old.user_id is not null and new.user_id is not null and old.user_id <> new.user_id then
    raise exception 'cook_owner_immutable' using errcode = '23514';
  end if;

  -- 做的日期：新增，或日期有改的時候檢查；已經存在的日期不重查（不影響舊資料）
  if new.user_id is not null and (tg_op = 'INSERT' or new.cooked_on is distinct from old.cooked_on) then
    select (now() at time zone coalesce(s.timezone, 'Asia/Taipei'))::date into v_today
      from (select 1) x left join public.user_settings s on s.user_id = new.user_id;
    if new.cooked_on > v_today + 1 then
      raise exception 'invalid_argument: cooked_on' using errcode = '22023', detail = 'future';
    end if;
  end if;

  return new;
end;
$$;
