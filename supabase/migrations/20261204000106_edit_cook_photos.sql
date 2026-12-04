-- 2-23 編輯紀錄的照片
-- update_cook 多一個 p_photos（完整的照片清單，null 是不動）：發佈後的照片新增、拿掉、排序
-- 和文字的修改在同一個函式、同一個交易裡存好，一起成功或一起不做。
-- 1. 只有作者能改（原本就只找得到自己的紀錄）；發佈後至少 1 張、最多 max_photos_per_cook 張
-- 2. 路徑由照片 ID 與作者算出來（apply_cook_photos），拿不到別人的檔案；別人的照片 ID 會被擋
-- 3. 不改 published_at；update_cook 一定會更新 cooks.updated_at，並發的修改照樣用 cook_conflict 擋
-- 4. 舊版 App 只送四個參數時照樣能存（p_photos 有預設值）。
--    參數多一個就是另一個函式，舊的要先拿掉，不然只送四個參數的呼叫會因為兩個都符合而報錯。

drop function public.update_cook(uuid, timestamptz, jsonb, jsonb);

create function public.update_cook(
  p_id uuid,
  p_expected_updated_at timestamptz,
  p_fields jsonb default '{}',
  p_sources jsonb default null,
  p_photos jsonb default null
)
returns public.cooks
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := private.require_active_user();
  v_cook public.cooks;
  v_title text;
  v_body text;
  v_subtitle text;
  v_text_changed boolean;
begin
  p_fields := coalesce(nullif(p_fields, 'null'::jsonb), '{}');
  p_sources := nullif(p_sources, 'null'::jsonb);
  perform private.assert_json_matches('fields', '{
    "type": "object", "additionalProperties": false,
    "properties": {
      "title": { "type": "string" },
      "subtitle": { "type": ["string", "null"] },
      "body": { "type": ["string", "null"] },
      "cooked_on": { "type": "string", "pattern": "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
      "visibility": { "enum": ["friends", "private"] },
      "distance": { "enum": ["same", "tweak", "major", "remix", null] }
    }
  }', p_fields);
  p_photos := nullif(p_photos, 'null'::jsonb);
  if p_photos is not null then
    perform private.assert_json_matches('photos', '{
      "type": "array", "maxItems": 50,
      "items": {
        "type": "object", "required": ["id", "width", "height"], "additionalProperties": false,
        "properties": {
          "id": { "type": "string" },
          "width": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "height": { "type": "integer", "minimum": 1, "maximum": 4000 },
          "caption": { "type": ["string", "null"] },
          "taken_at": { "type": ["string", "null"] }
        }
      }
    }', p_photos);
  end if;
  if p_sources is not null then
    perform private.assert_json_matches('sources', '{
      "type": "array", "maxItems": 20,
      "items": {
        "type": "object", "required": ["kind"], "additionalProperties": false,
        "properties": {
          "kind": { "type": "string" }, "ancestor_id": { "type": "string" },
          "source_cook_id": { "type": "string" }, "try_later_id": { "type": ["string", "null"] }
        }
      }
    }', p_sources);
  end if;

  select * into v_cook from public.cooks c where c.id = p_id and c.user_id = v_user for update;
  if not found then
    raise exception 'cook_not_found' using errcode = 'P0002';
  end if;
  if v_cook.status <> 'published' or v_cook.deleted_at is not null or v_cook.purged_at is not null then
    raise exception 'cook_not_editable' using errcode = '23514';
  end if;
  if v_cook.updated_at <> p_expected_updated_at then
    raise exception 'cook_conflict' using errcode = 'P0001';
  end if;

  v_title := case when p_fields ? 'title'
    then btrim(regexp_replace(p_fields ->> 'title', '\s*[\r\n]+\s*', ' ', 'g'))
    else v_cook.title end;
  if v_title = '' then
    raise exception 'cook_incomplete' using errcode = '23514', detail = 'title';
  end if;
  v_body := case when p_fields ? 'body' then nullif(btrim(p_fields ->> 'body'), '') else v_cook.body end;
  v_subtitle := case when p_fields ? 'subtitle' then private.clean_subtitle(p_fields ->> 'subtitle') else v_cook.subtitle end;
  v_text_changed := v_title is distinct from v_cook.title or v_body is distinct from v_cook.body
    or v_subtitle is distinct from v_cook.subtitle;

  update public.cooks c set
    title = v_title,
    subtitle = v_subtitle,
    body = v_body,
    cooked_on = coalesce((p_fields ->> 'cooked_on')::date, c.cooked_on),
    visibility = coalesce(p_fields ->> 'visibility', c.visibility),
    distance = case when p_fields ? 'distance' then p_fields ->> 'distance' else c.distance end,
    edited_at = case when v_text_changed then now() else c.edited_at end
  where c.id = p_id;

  -- 照片清單（完整清單）：和文字一起在這個交易裡存好。發佈後至少 1 張；上限與路徑檢查在 apply_cook_photos。
  -- 拿掉的照片只刪資料列，檔案由每週的孤兒照片檔掃描清掉。不動 published_at，動態上的位置不變。
  if p_photos is not null then
    if jsonb_array_length(p_photos) < 1 then
      raise exception 'cook_incomplete' using errcode = '23514', detail = 'photos';
    end if;
    perform private.apply_cook_photos(v_user, p_id, p_photos);
  end if;
  if p_sources is not null then
    perform private.apply_cook_sources(p_id, p_sources);
  end if;
  -- 「用了」：來源或日期有動時，整份再檢查一次（不晚於這一筆、最多 5 個）
  if p_sources is not null or p_fields ? 'cooked_on' then
    perform private.check_cook_uses(p_id);
  end if;

  if v_text_changed then
    update public.cook_diffs d set stale = true where d.cook_id = p_id;
    perform private.enqueue_organize_cook(p_id, interval '5 minutes');
  end if;

  select * into v_cook from public.cooks c where c.id = p_id;
  return v_cook;
end;
$$;

revoke execute on function public.update_cook(uuid, timestamptz, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.update_cook(uuid, timestamptz, jsonb, jsonb, jsonb) to authenticated;
