-- 家人的資料表與權限（M2-01；05 KitchenMember、KitchenJoinCode、Notification、NotificationDigest；16 第三、四節）
-- 只建資料表與權限；產生代碼、加入廚房、寫待送、送出通知的函式與觸發器在後面幾段。
-- 廚房邀請沿用 invites（type = 'kitchen'、kitchen_id 已經有了）。

---------------------------------------------------------------------------
-- 一、成員的看過時間
---------------------------------------------------------------------------

-- 同廚房的人讀得到（沿用整張表的讀取授權）；沒有給欄位更新權限，之後只經 mark_kitchen_seen 寫
alter table public.kitchen_members
  add column shopping_seen_at timestamptz,
  add column pantry_seen_at timestamptz;

---------------------------------------------------------------------------
-- 二、讓家人加入的代碼
---------------------------------------------------------------------------

create table public.kitchen_join_codes (
  id uuid primary key check (private.is_uuid_v7(id)),
  kitchen_id uuid not null references public.kitchens (id) on delete cascade,
  created_by uuid references auth.users (id) on delete set null,
  -- 只存雜湊，不存 6 碼原始值
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  used_by uuid references auth.users (id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  -- 用掉的人刪了帳號時 used_by 變空，used_at 保留，代碼仍算用過
  check (used_by is null or used_at is not null)
);

create index kitchen_join_codes_code_hash on public.kitchen_join_codes (code_hash);
create index kitchen_join_codes_kitchen_creator on public.kitchen_join_codes (kitchen_id, created_by);

-- 沒有任何政策、不授權給任何 API 角色：只經資料庫函式
alter table public.kitchen_join_codes enable row level security;
revoke all on public.kitchen_join_codes from anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 三、通知
---------------------------------------------------------------------------

create table public.notifications (
  id uuid primary key check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in (
    'friend_request', 'friend_accepted', 'friend_share', 'reaction', 'comment', 'comment_reply', 'recipe_bookmarked',
    'cooked_your_recipe',
    'kitchen_invite', 'kitchen_member_joined', 'kitchen_member_left', 'kitchen_role_changed',
    'kitchen_shopping_changed', 'kitchen_shopping_stocked'
  )),
  -- 做這件事的人；刪帳號後變空，畫面顯示「已刪除的使用者」
  actor_id uuid references auth.users (id) on delete set null,
  target_type text check (target_type is null or char_length(target_type) between 1 and 40),
  target_id uuid,
  -- 合併型的通知才有（05 NotificationData）
  data jsonb check (
    data is null or extensions.jsonb_matches_schema(
      '{
        "type": "object",
        "properties": {
          "schemaVersion": { "const": 1 },
          "kitchenId": { "type": "string", "pattern": "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
          "added": { "type": "integer", "minimum": 0 },
          "updated": { "type": "integer", "minimum": 0 },
          "removed": { "type": "integer", "minimum": 0 },
          "names": { "type": "array", "maxItems": 3, "items": { "type": "string", "minLength": 1 } }
        },
        "required": ["schemaVersion", "kitchenId", "added", "updated", "removed", "names"],
        "additionalProperties": false
      }'::json,
      data
    )
  ),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check ((target_type is null) = (target_id is null)),
  check (data is null or type in ('kitchen_shopping_changed', 'kitchen_shopping_stocked'))
);

create index notifications_user_created on public.notifications (user_id, created_at desc);
create index notifications_user_unread on public.notifications (user_id) where read_at is null;

-- 本人讀、刪、標已讀；新增只經觸發器與排程函式
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

create policy "本人讀自己的通知" on public.notifications
  for select to authenticated
  using (user_id = (select auth.uid()));
create policy "本人把自己的通知標已讀" on public.notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and private.is_active_user());
create policy "本人刪自己的通知" on public.notifications
  for delete to authenticated
  using (user_id = (select auth.uid()) and private.is_active_user());

---------------------------------------------------------------------------
-- 四、待送的合併通知（只在後端）
---------------------------------------------------------------------------

-- 送出後整筆刪掉，所以表裡都是還沒送出的
create table public.notification_digests (
  id uuid primary key default private.uuid_v7() check (private.is_uuid_v7(id)),
  user_id uuid not null references auth.users (id) on delete cascade,
  kitchen_id uuid not null references public.kitchens (id) on delete cascade,
  actor_id uuid not null references auth.users (id) on delete cascade,
  type text not null check (type in ('kitchen_shopping_changed', 'kitchen_shopping_stocked')),
  -- 最多列 50 樣；超過的只在 overflow 累加數量，lastAt 是其中最後一個變動的時間
  items jsonb not null check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "properties": {
        "schemaVersion": { "const": 1 },
        "items": {
          "type": "array",
          "maxItems": 50,
          "items": {
            "type": "object",
            "properties": {
              "name": { "type": "string", "minLength": 1 },
              "op": { "enum": ["add", "update", "remove", "stock"] },
              "at": { "type": "string", "minLength": 1 }
            },
            "required": ["name", "op", "at"],
            "additionalProperties": false
          }
        },
        "overflow": {
          "type": "object",
          "properties": {
            "add": { "type": "integer", "minimum": 0 },
            "update": { "type": "integer", "minimum": 0 },
            "remove": { "type": "integer", "minimum": 0 },
            "stock": { "type": "integer", "minimum": 0 },
            "lastAt": { "type": "string", "minLength": 1 }
          },
          "required": ["add", "update", "remove", "stock", "lastAt"],
          "additionalProperties": false
        }
      },
      "required": ["schemaVersion", "items"],
      "additionalProperties": false
    }'::json,
    items
  )),
  deliver_at timestamptz not null default (now() + interval '10 minutes'),
  created_at timestamptz not null default now()
);

-- 同一位收件人、同一個廚房、同一位家人、同一種變動只有一筆
create unique index notification_digests_one_pending
  on public.notification_digests (user_id, kitchen_id, actor_id, type);
create index notification_digests_deliver_at on public.notification_digests (deliver_at);

alter table public.notification_digests enable row level security;
revoke all on public.notification_digests from anon, authenticated, service_role;

---------------------------------------------------------------------------
-- 五、通知的開關（05 UserSettings.social.notify）
---------------------------------------------------------------------------

-- 鍵是通知類型，沒設定的當作開啟
alter table public.user_settings
  add column social_notify jsonb not null default '{"schemaVersion": 1}'
  check (extensions.jsonb_matches_schema(
    '{
      "type": "object",
      "properties": {
        "schemaVersion": { "const": 1 },
        "friend_request": { "type": "boolean" },
        "friend_accepted": { "type": "boolean" },
        "friend_share": { "type": "boolean" },
        "reaction": { "type": "boolean" },
        "comment": { "type": "boolean" },
        "comment_reply": { "type": "boolean" },
        "recipe_bookmarked": { "type": "boolean" },
        "cooked_your_recipe": { "type": "boolean" },
        "kitchen_invite": { "type": "boolean" },
        "kitchen_member_joined": { "type": "boolean" },
        "kitchen_member_left": { "type": "boolean" },
        "kitchen_role_changed": { "type": "boolean" },
        "kitchen_shopping_changed": { "type": "boolean" },
        "kitchen_shopping_stocked": { "type": "boolean" }
      },
      "required": ["schemaVersion"],
      "additionalProperties": false
    }'::json,
    social_notify
  ));

-- 和其他設定一樣：本人讀、本人改（列的限制由既有的 RLS 政策判斷）
grant update (social_notify) on public.user_settings to authenticated;
