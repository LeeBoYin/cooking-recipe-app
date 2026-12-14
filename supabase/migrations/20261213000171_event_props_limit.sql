-- 產品事件的屬性上限放寬到 20（含 schemaVersion）。
-- 原本是 9，`cook.publish` 有 11 個欄位會寫不進去，`track_events` 一次插入整批，同一批的其他事件也一起丟掉。
-- 只是放寬：現有資料一定通過，舊版 App 送的內容不變。其他規則（型別、字串 32 字以內）照舊。
-- 上限和 packages/core 的事件清單由前端測試比對（apps/web/src/data/eventNames.test.ts）。
alter table public.product_events
  drop constraint product_events_props_check,
  add constraint product_events_props_check check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "required": ["schemaVersion"],
      "properties": {"schemaVersion": {"const": 1}},
      "additionalProperties": {"oneOf": [{"type": "string", "maxLength": 32}, {"type": "integer"}, {"type": "boolean"}]},
      "maxProperties": 20
    }'::json, props));
