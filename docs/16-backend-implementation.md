# 16 後端實作規格

**用途**：把 [04 架構](04-architecture.md) 與 [05 資料模型](05-data-model.md) 的設計整理成可以照著做的清單：資料表、外鍵、權限、資料庫函式、Edge Functions、觸發器、排程、金鑰。設計的理由與欄位意義仍以 04、05 為準；兩邊有出入時，先回頭修正設計文件，再改這份。

---

## 一、慣例

| 項目 | 規則 |
|------|------|
| 命名 | 資料表、欄位、函式一律 snake_case（`cooked_on`、`publish_cook`）；05 的 camelCase 只是文件寫法。資料表用複數（`cooks`），字典表加 `dict_` 前綴（一道菜例外，見第三節） |
| 型別 | 用 `supabase gen types` 從資料庫產生 TypeScript 型別，放在 `packages/shared-types`；不手寫一份重複的型別 |
| ID | `uuid`，由手機或後端產生 UUID v7；後端檢查格式。新增一律「已經存在就略過」，重送不會產生兩筆 |
| 時間 | `timestamptz` 存時間點，`date` 存某一天；`created_at`、`updated_at` 由資料庫預設值與觸發器設定 |
| 列舉 | `text` 加 `CHECK`，不用 Postgres 的 `ENUM` |
| 內嵌 JSON | `jsonb`，寫入時用 `pg_jsonschema` 檢查；每個欄位帶 `schema_version` |
| 軟刪除 | `deleted_at`；唯一索引一律加 `WHERE deleted_at IS NULL` |
| 多步驟的動作 | 一律寫成資料庫函式（RPC），一次全部成功或全部不做 |
| 欄位授權 | 每張表先收回 API 角色（`anon`、`authenticated`）的所有權限，再只開放 App 可以直接改的欄位；其他欄位只經資料庫函式改 |
| 輔助函式 | 權限規則用的判斷放在 `private` schema（不經 API 公開），用 `SECURITY DEFINER` 並固定 `search_path` |
| 雲端的 `service_role` | 對資料表沒有預設的讀寫權限：Edge Function 要直接讀的表明確 `grant select`，寫入走 `SECURITY DEFINER` 函式；pgTAP 用「收回權限」模擬雲端 |
| 權限測試 | pgTAP，放在 `supabase/tests/`；新增資料表時一起寫，CI 每次都跑 |
| 結構快照 | `supabase/schema.sql`，改了結構就跑 `pnpm db:schema` 更新，過期時 CI 會擋（見下面〈結構快照〉） |

### 結構快照

函式每次都是用新的 migration 整支 `create or replace`，只看 migration 看不出改了哪幾行。`supabase/schema.sql` 是目前的完整結構，讓 PR 直接顯示差異。它只給人看，不會被執行。

- **範圍**：`public` 與 `private` 的資料表、限制、索引、函式、觸發器、RLS 政策、授權；extension、`storage` 上我們建的政策、Realtime 的資料表。
- **不含資料**：Storage 的 bucket 設定和 pg_cron 的排程是資料列，不在快照裡，要看 migration。
- **產生**：`pnpm db:schema`（`scripts/schema-snapshot.ts`）。資料庫套用的 migration 要和 `supabase/migrations/` 完全一樣，不然指令會停下來。
- **本機資料庫套著別的分支的 migration 時**：另起一個暫時的資料庫，做完關掉。

```bash
tmp=$(mktemp -d) && mkdir "$tmp/supabase" && cp -R supabase/migrations "$tmp/supabase/"
printf 'project_id = "schema-snapshot"\n[db]\nport = 54422\nshadow_port = 54420\nmajor_version = 17\n[db.seed]\nenabled = false\n' > "$tmp/supabase/config.toml"
supabase db start --workdir "$tmp"
SCHEMA_DB_CONTAINER=supabase_db_schema-snapshot pnpm db:schema
supabase stop --no-backup --workdir "$tmp"
```

## 二、環境、擴充套件與金鑰

**環境**

| 環境 | 用途 |
|------|------|
| 本機 | Supabase CLI＋OrbStack，開發與寫 migration |
| 測試 | 第二個 Supabase 免費專案；Netlify 的測試站（與需要時才打開的部署預覽）連到這裡；不放真實使用者資料 |
| 正式 | 第一個 Supabase 免費專案；Netlify 正式網址 |

**擴充套件**

| 套件 | 用途 |
|------|------|
| `pg_cron` | 排程（背景工作派發、每日維護） |
| `pg_net` | 從資料庫呼叫 Edge Function（背景工作、推播） |
| `pg_jsonschema` | 檢查內嵌 JSON 的格式 |
| `pg_trgm` | 菜名對字典的相似度比對（`match_dish`、挑候選） |
| `pgcrypto` | 邀請連結、好友代號的亂數；6 碼邀請碼的雜湊 |

**金鑰與設定**

| 名稱 | 存在哪裡 | 說明 |
|------|---------|------|
| `ANTHROPIC_API_KEY` | Supabase 的秘密設定（正式、測試各一把） | 只有 `background-jobs` 函式讀得到；Claude Console 另設每月上限 |
| `VAPID_PRIVATE_KEY`、`VAPID_PUBLIC_KEY` | 各專案的 Edge Function Secrets（私密與公開各一個） | `push` 函式簽 VAPID（推播）。金鑰用 `npx web-push generate-vapid-keys` 產生，兩個專案可以共用同一組；選填 `VAPID_SUBJECT`（聯絡方式，預設 `https://tsu-siann.today`） |
| `VITE_VAPID_PUBLIC_KEY` | Netlify 的環境變數（和 `VAPID_PUBLIC_KEY` 同一個值） | 前端訂閱推播用；沒設就不顯示推播相關的畫面 |
| `push_url` | 各專案資料庫的 Vault | `push` 函式的網址（`https://<專案 ID>.supabase.co/functions/v1/push`）；通行證沿用 `background_jobs_token`。Vault 沒設就不推播，通知照常留在 App 內 |
| Google 登入的用戶端 ID 與密鑰 | Supabase Auth 設定 | 正式站只用 Google；密碼登入只給本機與測試站的測試帳號 |
| `SUPABASE_ACCESS_TOKEN`、專案 ID | GitHub 的秘密設定 | GitHub Actions 部署 migration 與 Edge Functions |
| `MAINTENANCE_TOKEN` | 各專案的 Edge Function Secrets；GitHub 的秘密設定 `MAINTENANCE_TOKEN_STAGING`、`MAINTENANCE_TOKEN_PRODUCTION` | 呼叫 `maintenance` 的通行證 |
| `BACKGROUND_JOBS_TOKEN` | 各專案的 Edge Function Secrets；另存一份在資料庫的 Vault（`background_jobs_token`），Vault 另存函式網址（`background_jobs_url`） | 資料庫排程呼叫 `background-jobs` 的通行證與網址；Vault 沒設就不派發（任務留在佇列） |
| `SUPABASE_URL`、`SUPABASE_ANON_KEY` | Netlify 的環境變數 | 公開的，前端用 |

## 三、資料表

刪除時：**連動**＝一起刪；**空值**＝改成空；**限制**＝有資料時不能刪。使用者刪除帳號不直接靠外鍵連動處理內容，由 `delete_account` 依 05〈刪除〉的規則先處理（墓碑、改成空），再刪 `auth.users`。

### 帳號

| 資料表 | 主鍵 | 外鍵（刪除時） | 階段 |
|-------|------|--------------|------|
| `user_profiles` | `user_id` | `auth.users`（連動） | 一 |
| `user_identities` | `user_id` | `auth.users`（連動） | 一 |
| `user_settings` | `user_id` | `auth.users`（連動） | 一。`notify` 是 `jsonb`（`schemaVersion` 1，鍵只能是通知類型的代碼）；`onboarding_completed_steps`、`onboarding_completed_at` 攤平成欄位；`feed_order`（`related`、`time`，預設 `time`）是 `text`＋`CHECK`，本人可以直接改；`suggest_me`、`show_suggestions`（`boolean`，預設都是 `true`）本人可以直接改 |
| `entitlements` | `user_id` | `auth.users`（連動） | 一。本人只能讀，寫入只經註冊與 `admin_set_user_plan` |
| `invites` | `id` | `invited_by`（空值）；`accepted_user_id`（空值） | 一 |
| `invite_code_attempts` | `source_hash` | — | 一 |
| `waitlist_entries` | `id` | — | 二 |
| `push_subscriptions` | `id` | `user_id`（連動） | 三。`endpoint` 唯一；本人只能讀自己的（金鑰欄位手機讀不到）與刪除，新增更新只走 `subscribe_push`（同時從登入憑證記下 `session_id`，手機讀不到）；`push_prepare` 只回 `auth.sessions` 裡那次登入還在（沒過期）的訂閱，`session_id` 空的只要帳號有任何登入就回；登出不刪訂閱；每人最多 10 台；`unsubscribe_push` 取消。建立通知後由觸發器 `private.dispatch_push`（AFTER INSERT）處理：反應通知只在 `notifications.push_due_at` 記下「建立時間加 `app_config.reaction_push_delay_minutes`（預設 1 分鐘）」，由排程 `reaction-push` 到期才送；其他類型立刻用 `pg_net` 叫 `push`（兩邊都經 `private.send_push_request`）。合併進既有通知時不再推；`push_prepare`、`push_report` 只有 `service_role` 能呼叫 |

### 一道菜、版本與紀錄

| 資料表 | 主鍵 | 外鍵（刪除時） | 階段 |
|-------|------|--------------|------|
| `dishes` | `id`（`text`） | `emerged_from_version_id` → `versions`（空值） | 一。字典匯入只新增或更新 `origin = 'dictionary'` 的列；`emerged` 只由 `private.emerge_dish` 建立（階段三）。`name` 是 `text`、`aliases` 是 `text[]`；比對用的 `match_terms`（名稱與別名正規化後的 `text[]`：全形轉半形、去空白、英文轉小寫）由匯入計算，建 GIN 與 `pg_trgm` 索引 |
| `versions` | `id` | `user_id`（空值，刪帳號時）；`dish_id` → `dishes`（限制）；`branched_from_version_id` → `versions`（空值）；`starred_cook_id` → `cooks`（空值，延遲檢查）；`continued_from_cook_id` → `cooks`（空值）；`venue_user_id`（空值） | 一。沒有 `deleted_at`（版本不能單獨刪除）；`dish_id` 與 `dish_matched_by` 同時有或同時沒有 |
| `cooks` | `id` | `user_id`（空值，刪帳號時留墓碑）；`version_id` → `versions`（限制：版本只在最後一筆刪除時才刪）；`wish_id` → `wishes`（空值：草稿從哪一筆想做開始的）；`not_same_dish_key`（`text`，空值，最多 64 字：草稿上回答「不是這道菜」的那道菜，見 05） | 一 |
| `cook_sources` | `id` | `cook_id`（連動）；`source_cook_id` → `cooks`（限制：有人參考的紀錄只能變墓碑，不能刪）；`ancestor_id` → `ancestors`（限制）；`try_later_id` → `try_laters`（空值） | 一（`ancestor`）／二（`continue`）／三（`adopt`） |
| `ancestors` | `id` | — | 一。`key` 唯一；只由 `link` 函式經 `upsert_ancestor` 寫 |
| `wishes` | `id` | `user_id`（連動）；`dish_id`（空值）；`source_cook_id` → `cooks`（限制，同 `cook_sources`）；`ancestor_id`（限制）；`cooked_cook_id` → `cooks`（空值）；`source_wish_id` → `wishes`（空值，那則真正刪除時設成空：從哪一則朋友的想做按「我也想做」） | 一（`source_wish_id`：二） |
| `wish_collections` | `id` | `user_id`（連動） | 二。想做的清單；`name` 去掉前後空白後存，長度依 `text_limits.wish_collection_name`（20）；`(user_id, btrim(name)) WHERE deleted_at IS NULL` 唯一 |
| `wish_collection_items` | `(collection_id, wish_id)` | `collection_id` → `wish_collections`（連動）；`wish_id` → `wishes`（連動）；`user_id`（連動） | 二。另建 `(wish_id)` 索引 |
| `try_laters` | `id` | `user_id`（連動）；`source_cook_id` → `cooks`（限制）；`version_id`（空值）；`adopted_cook_id`（空值） | 三。`change_key`、`label` 從版本比較的差異標籤按的才有 |
| `photos` | `id` | `user_id`（連動） | 一。`owner_type` 只有 `cook`、`avatar`；`owner_id` 不設外鍵，依 `owner_type` 由觸發器檢查；資料列直接刪除（沒有 `deleted_at`）；`(owner_type, owner_id, sort_order)` 唯一，延到交易結束才檢查 |
| `cook_diffs` | `cook_id` | `cooks`（連動） | 一。只由 `complete_organize_cook` 寫 |
| `dish_change_stats` | `(dish_id, change_key)` | `dishes`（連動） | 三。只由每日排程寫 |
| `version_comparisons` | `id` | `version_a_id`、`version_b_id` → `versions`（連動）；`cook_a_id`、`cook_b_id` → `cooks`（連動） | 三。`(version_a_id, version_b_id)` 唯一、`version_a_id < version_b_id`；只由 `private.queue_comparisons` 建立、`complete_compare_versions` 寫結果 |
| `share_links` | `id` | `user_id`、`cook_id`（都連動） | 二。`token` 唯一；`(cook_id) WHERE revoked_at IS NULL` 唯一。紀錄改成只有自己或刪除時，觸發器填 `revoked_at` |
| `join_requests` | `id` | `owner_user_id`（連動）；`cook_id` → `cooks`（空值）；`invite_id` → `invites`（空值） | 二。`(owner_user_id, btrim(name)) WHERE status = 'pending'` 唯一 |
| `join_request_attempts` | `id` | — | 二。限速用：來源的雜湊與時間，一天後刪除；沒有任何 API 角色能存取 |

### 社群

| 資料表 | 主鍵 | 外鍵（刪除時） | 階段 |
|-------|------|--------------|------|
| `friendships` | `id` | 兩位使用者（連動） | 二 |
| `friend_preferences` | `(user_id, friend_id)` | 兩位使用者（連動） | 二 |
| `cook_look_invites` | `(cook_id, invitee_id)` | `cook_id` → `cooks`（連動）；`invitee_id`（連動） | 二。請朋友來看（05 `CookLookInvite`） |
| `blocks` | `(user_id, blocked_user_id)` | 兩位使用者（連動） | 二 |
| `friend_codes` | `user_id` | 本人（連動） | 二 |
| `friend_code_lookups` | `user_id` | 本人（連動） | 二 |
| `friend_suggestion_dismissals` | `(user_id, dismissed_user_id)` | 兩位使用者（連動） | 二 |
| `friend_request_declines` | `(requester_id, target_id)` | 兩位使用者（連動） | 二 |
| `friend_request_waiting` | `(requester_id, target_id)` | 兩位使用者（連動） | 二 |
| `posts` | `id` | `author_id`（空值）；`venue_user_id`（空值）；`dish_id`（空值） | 二。`id` 等於 `cooks.id` 或 `wishes.id`（歡迎卡片等於新朋友的使用者 ID，時節卡等於 `seasonal_cards.id`），不設外鍵，由建立它的函式保證；本體真正刪除時由同一個函式刪（歡迎卡片在新朋友刪除帳號或拿掉時刪） |
| `seasonal_cards` | `id` | — | 二。時節卡（05 `SeasonalCard`），`(year, month)` 唯一 |
| `seasonal_links` | `id` | — | 二。食材的延伸閱讀（05 `SeasonalLink`），`(year, month, item_name, url)` 唯一；用年月對應時節卡，不設外鍵，因為比草稿早建立 |
| `comments` | `id` | `post_id` → `posts`（連動）；`user_id`（空值）；`parent_comment_id`（空值，回覆保留） | 二 |
| `reactions` | `id` | `post_id`（連動）；`user_id`（連動） | 二 |
| `comment_reactions` | `id` | `comment_id` → `comments`（連動）；`user_id`（連動） | 二 |
| `notifications` | `id` | `user_id`（連動）；`post_id`（連動）；`target_cook_id`（連動，選填：接著做、也做了的通知指向朋友新做的那一筆）；`feedback_id` → `feedback`（連動，選填：只有 `feedback_reply`） | 二 |
| `reaction_notices` | `post_id`、`actor_id` | `post_id`、`actor_id`（連動） | 二。記「誰對哪一則動態通知過反應」，同一個人對同一則只通知一次（取消再按、按別種都不再通知）；App 完全讀不到，只有 `toggle_reaction` 用 |
| `comment_reaction_notices` | `comment_id`、`actor_id` | `comment_id`、`actor_id`（連動） | 二。記「誰對哪一則留言通知過愛心」，同一個人對同一則留言只通知一次；App 完全讀不到，只有 `toggle_comment_reaction` 用 |
| `private.first_share_notified` | `user_id` | `auth.users`（連動） | 二。記誰已經送過「第一次分享」的通知（02 K），一個人一次；通知 90 天後清掉、紀錄可以刪，所以另外記；App 完全讀不到 |

### 只在後端

| 資料表 | 階段 | 說明 |
|-------|------|------|
| `app_config` | 一 | 單列設定，欄位見 05 `AppConfig` |
| `error_logs` | 一 | ADR-21 |
| `background_jobs` | 一 | 背景任務佇列。使用者不能讀寫。`kind`：`organize_cook`、`compare_versions`（階段三）、`seasonal_calendar`、`seasonal_draft`、`seasonal_links`、`dish_review`、`storage_cleanup`、`push`（保留；推播直接由觸發器叫 `push` 函式，不走佇列）。變成 `dead` 時由觸發器 `log_dead_job` 寫一筆 `error_logs`（只有任務種類與錯誤代號）。完成的 7 天後、放棄的 30 天後刪除 |
| `ai_usage_records`、`ai_spend_monthly`、`ai_rate_counters`、`ai_usage_alerts` | 一 | AI 用量與保護。沒有任何角色能直接存取，只經 `ai_guard_check`、`ai_record_usage`、`rate_check` 與 `admin_*`。`ai_usage_records.outcome`：`passed`／`rewritten`（部分項目被丟掉；時節卡是重寫後才過）／`blocked`。`user_id` 可以是空的：不是為哪一個人做的任務（時節卡），只算進全站的花費，不看個人的上限與異常 |
| `private.match_items` | 二 | 判斷兩筆是不是同一道菜要用的資料，每筆發佈的紀錄、每則想做一列（`cook_id` 或 `wish_id`）：`title_key`（菜名拿掉空白、標點）、`title_dish`（菜名完全等於哪一道菜的名稱或別名）、`source_keys`（自己的版本或想做，加上一路追到源頭的版本、想做、祖先的 ID，GIN 索引）、`has_source`（追得到網址或別人的紀錄、想做）。放在 `private`：來源會追到看的人看不到的紀錄；不加在 `cooks`、`wishes` 上，重算才不會動到 `updated_at`。只由觸發器與字典匯入寫，任何 API 角色都不能讀寫 |
| `private.version_suggested_names` | 二 | AI 認不出一道菜時的通用菜名，一個版本一列。放在 `private`：`versions` 看得到紀錄的朋友讀得到整列。只由 `complete_organize_cook` 寫；每日匯總與字典更新後的重新比對讀。任何 API 角色都不能存取 |
| `private.version_dish_objections` | 二 | 菜名結尾對到一道菜（`suffix`）、AI 卻認為是另一道時，AI 給的通用菜名，一個版本一列，帶著它不同意的 `dish_id`。放在 `private` 的理由同上。由 `complete_organize_cook` 寫、`admin_correct_dish` 刪；`admin_list_disputed_dishes` 讀，版本已經對到別道的不算。任何 API 角色都不能存取 |
| `unmatched_dish_names` | 二 | 後台字典審查用：每天從沒有 `dish_id` 的版本的已發佈紀錄，依版本的通用菜名、沒有就用紀錄的菜名（去頭尾空白、轉小寫）加上沒有 `dish_id` 的想做（從朋友的紀錄或想做帶過來、菜名沒改過的不算；有紀錄寫了一樣的菜名時跟著那筆的通用菜名）匯總寫入人數與筆數，不存是誰寫的；`suggested_name` 是這一組的通用菜名，沒有人的紀錄有通用菜名時是空的（`name` 是原文）；`review_status`（`new`、`seen`、`skip`）由管理員標記，重新匯總時保留。只由每日排程寫，`admin_*` 讀（只有一個人寫過的只回 `suggested_name`，沒有的不回；不回人數、筆數與最後一次出現的時間） |
| `private.dish_name_suggestions` | 二 | 每月檢討的建議，一個菜名一筆（`name_key` 參照 `unmatched_dish_names`，跟著刪）。所有 API 角色都不能直接讀寫：`complete_dish_review` 寫，`admin_list_unmatched_dishes` 讀。還算不算數由 `private.live_dish_suggestions` 判斷（規則見 05） |
| `calendar_days` | 二 | 每天的日曆（05 `CalendarDay`），主鍵 `date`。只經 `save_calendar_days` 寫、`seasonal_card_page` 與背景工作讀 |
| `admin_audit_logs` | 一 | 只能新增：修改、刪除、清空由觸發器擋下；`admin_user_id` 不設外鍵 |
| `analytics_identities` | 一 | 使用者與分析 ID 的對照；沒有 RLS 政策、不授權給任何 API 角色 |
| `product_events` | 一 | 產品事件；只經 `track_events` 寫入；名稱清單在 `private.product_event_names()`，和 `packages/core` 的白名單一致，有測試比對 |
| `product_metrics_monthly` | 二 | 每月匯總的產品數據，月份用台灣的日曆。`segment` 空字串＝全站（一律產生）；新手引導另外拆成每一步的開始、完成、跳過（`step:{步驟}:{動作}`，全站次數，一律產生）；推播開啟（`enabled:true`）與圖卡分享（`result:done`，取消的不算）也是分段的列，都由 `private.rollup_event_segments` 產生；依平台等分組，分析 ID 少於 5 個不產生。指標是計數與比例（發佈的紀錄、接著朋友做（`continue` 來源的筆數，只算接著做的那一筆）、收下改法（`adopt` 來源）、想做、好友、留言、反應、AI 費用、菜名怎麼對到一道菜（`cooks_dish_*`、`wishes_dish_*`，只有筆數；想做沒有記是怎麼對到的，匯總時用比對函式回推），以及每個產品事件的次數與人數），不含任何內容 |
| `perf_samples`、`perf_daily` | 二 | 載入與操作速度的原始資料（90 天）與每天的匯總（欄位見 05 `PerfSample`、`PerfDaily`，指標見 14 第三節）。沒有 RLS 政策、不授權給任何 API 角色：只經 `track_perf` 寫、`admin_get_perf` 讀。評等的門檻只寫在 `private.perf_rating` |
| `feedback` | 二 | 回報問題／給建議（欄位見 05 `Feedback`）。`user_id` 連動 `auth.users`。只經 `submit_feedback`、`my_feedback` 與 `admin_*` 存取 |
| `announcements` | 三 | |
| `feature_flags` | 需要時 | |
| `content_reports` | 公開上線前 | 檢舉 |

### 字典（唯讀）

`dict_ingredients`、`dict_techniques`、`dict_equipment_types`、`dict_calendar`（台灣的日曆，一列；時節卡用）、`dict_ingredient_guides`（食材的介紹，一樣一列，主鍵 `name`），以及記錄目前版本的 `dict_version`；一道菜匯入 `dishes`（因為還有新長出來的菜，不能整批取代）。

- 唯一來源是程式碼庫裡的字典檔（見 [07](07-equipment-techniques.md)）；每次部署由 GitHub Actions 匯入，使用者與 App 都不能寫。
- 匯入：`scripts/dictionaries-sql.ts` 把字典檔轉成一行 `select private.import_dictionaries(…)`，在同一個交易裡更新所有字典表並記下版本（字典內容的雜湊）。部署時先套用 migration，再用 `psql` 經連線池執行；本機的 `pnpm db:reset` 會一起匯入。
- 匯入時檢查：ID 不能從字典檔消失、`relativeIds`、`replacedBy` 與節日的 `dishIds`、當季食材的 `ingredientId` 參照的 ID 都要存在、24 節氣各一筆、1–12 月每個月都有當季食材、同名食材的月份不重疊、食材的介紹對得到當季食材、名稱不能是空的、`dishes` 的字典 ID 不能和 `emerged` 的撞到、同一份字典裡沒淘汰的項目不能共用名稱或別名（一道菜、食材、手法、廚具都一樣）。比對鍵由 `private.normalize_term` 計算，和 `packages/core` 的 `normalizeTerm` 是同一套規則。
- 匯入之後，同一個交易裡重新比對（`private.rematch_dishes`，不用叫 AI）：先 `private.match_dish`（`dish_matched_by = 'dictionary'`），對不到再 `private.match_dish_suffix`（`suffix`）。**程式比對出來的結果都重算**，字典拆細或補了別名，舊的資料跟著變準（例：起司蛋糕拆出巴斯克後，「巴斯克起司蛋糕」的想做改對到巴斯克）。
  - 版本：`dish_id` 是空的、或 `dish_matched_by` 是 `dictionary`、`suffix` 的原版，用第一筆發佈的紀錄的菜名重算；另開的版本跟著原版。`ai`、`admin` 的不動。
  - 菜名還是對不到、但有 AI 給的通用菜名（`private.version_suggested_names`）的版本：通用菜名用 `private.match_dish` 完全相同才補上，記 `ai`，原版和它另開的版本一起。字典補了新的菜或別名，舊紀錄不必再叫 AI 就跟上。
  - 想做：沒有來源紀錄、或來源版本還沒有一道菜的，用自己的菜名重算；來源版本有一道菜的跟著來源，不在這裡算。
  - 重算的結果是空的（例：對到的詞被拿掉了）時保留原本的，不把已經有的一道菜清掉；結果和原本一樣的不寫，只更新有變的。版本改了 `dish_id` 之後，`posts`、跟著它的想做與下次試試照原本的觸發器同步；不重新排背景整理。部署與本機呼叫的 `private.import_dictionaries` 是外層，先呼叫 `import_dictionaries_core`（匯入）、`private.import_calendar`（日曆；格式由 `dict_calendar` 的 check 擋），再重新比對；要改匯入內容就改這兩支。比對用 `dishes.match_terms` 的 GIN 索引；另有 `private.dish_trgm_text(match_terms)` 的 `pg_trgm` 索引，背景整理挑「一道菜的候選」時用相似度排序（1-13）。
- **菜名的結尾比對**（`private.match_dish_suffix(p_title)`）：中文菜名的主體通常在最後面，前面是口味、做法、出處（版本的差異）。菜名先照 `normalize_term` 正規化，再拿掉表情符號與標點，找結尾是哪一個比對詞，取最長的。比對詞只用**一道菜的正式名稱**與**正規化後三個字以上的別名**：兩個字的別名意思太寬（「香菇肉粥」會被「肉粥」對到皮蛋瘦肉粥）。淘汰的菜有 `replaced_by` 才算，跟著它走到接替的那一道；沒有接替的不算。例：「白蘭地風味牛肉咖哩飯」→ 咖哩飯、「抹茶提拉米蘇」→ 提拉米蘇、「照燒雞肉炒麵」→ 炒麵。
  - **英文從完整的字開始**：「Carrot Cake」是蛋糕，「Pancake」不是。
  - **去掉括號、依符號切段**：菜名常加備註（「番茄炒蛋(少油版)」「提拉米蘇｜免烤箱」）。先拿掉括號和裡面的字，再依標點與符號切成幾段，每段先看完全相同、再看結尾；某一段的結尾對不到時，再依空白切（「滷肉飯 v3」；英文字之間的空白不切，這一步也不看兩個字的別名）。各段加起來**只對到一道才採用**，兩道以上（「滷肉飯+燙青菜」）當沒對到，留給 AI。
  - **先後順序**：整個菜名完全相同（`private.match_dish`，呼叫的人先試）→ 對到的詞跨過符號時照整個菜名的結尾（「戚風-蛋糕」是戚風蛋糕，切開會變成蛋糕）→ 切段 → 括號外面都對不到時，才連括號裡面一起看（「晚餐（滷肉飯）」）。沒有符號的菜名只有一段，結果就是看結尾；表情符號不切段。
  - 每一段的結尾由 `private.match_dish_ending(p_text)` 判斷。切段對到的也記 `suffix`：和結尾一樣是程式推的，背景整理可以改得更準。
- **舊紀錄重新整理**（`private.requeue_unmatched_cooks(p_before)`）：版本沒有一道菜、也沒有通用菜名的，排一次 `organize_cook`，一個版本一筆（第一筆還在的發佈紀錄）。`p_before` 之後整理過的、正在排隊的不排，所以帶同一個時間重跑不會重複花錢。只在 migration 或手動執行，不開放給任何 API 角色。
- 字典 ID 永遠不刪、不改名；淘汰的標 `deprecated`，所以外鍵用「限制」不會擋到部署。

## 四、權限（RLS）

**判斷函式**（`private` schema，`SECURITY DEFINER`）

| 函式 | 判斷 |
|---|---|
| `is_friend(a, b)` | 已接受的好友 |
| `is_blocked(a, b)` | 任一方封鎖了另一方 |
| `is_friend_of_friend(a, b)` | 不是好友，但有一位共同的好友（不算被任一方封鎖的人） |
| `mutual_friends(p_viewer, p_others)` | 我和每一個人的共同好友：最多兩位的 ID 與暱稱（順序相同）、還有沒有更多；停用的、和任一方有封鎖的不列，沒有可以列的人就沒有那一列。和我有最多共同好友的在前，一樣多時照暱稱。`my_friend_requests`、`my_sent_friend_requests`、`friend_suggestions`、`mutual_friends_preview` 共用 |
| `can_view_cook(viewer, cook)` | 階段一只有作者本人；階段二起：作者本人；或者：已發佈、`visibility = 'friends'`、沒刪除、沒變墓碑、沒有和作者互相封鎖，而且 viewer 是作者的好友、場地主人的好友，或場地主人本人 |
| `can_view_post(viewer, post)` | 紀錄的照 `can_view_cook`；想做的：作者本人，或作者的好友且 `visibility = 'friends'`；都要沒和作者互相封鎖。時節卡：所有啟用中的使用者 |
| `identity_level(viewer, user)` | `self`／`named`（好友、朋友的朋友）／`anonymous`（更遠或互相封鎖）。族譜與留言顯示名字前都經它 |

所有寫入另外檢查帳號狀態是「啟用中」。

| 資料表 | 讀 | 新增 | 修改 | 刪除 |
|-------|----|------|------|------|
| `user_settings` | 本人 | 註冊時 | 本人 | — |
| `user_identities` | `identity_level` 不是 `anonymous` 的人；在看的人看得到的動態底下留言（沒刪除）的人。互相封鎖一律看不到 | 註冊時 | 本人 | — |
| `dishes` | 所有已登入的人 | 字典匯入；`emerged` 由函式 | — | — |
| `versions` | 本人；看得到它任何一筆紀錄的人 | 函式（`publish_cook`） | 函式（`star_cook`、`set_version_label`） | 函式 |
| `cooks` | `can_view_cook`；草稿只有作者 | 函式（`save_cook`） | 函式（`save_cook`、`update_cook`） | 函式（`delete_cook` 軟刪除） |
| `cook_sources` | 看得到那筆紀錄的人（來源紀錄看不到時，只回傳「有一筆來源」，不帶來源 ID，由函式組） | 函式 | — | 函式 |
| `ancestors` | 自己的紀錄或想做用到的；看得到的紀錄或想做用到的 | 函式（`upsert_ancestor`，只給 `service_role`） | 同新增 | — |
| `wishes` | 本人（備註只有本人看得到，所以朋友不直接讀這張表；分享出去的想做由動態的讀取函式只回傳菜名、動態的話、祖先、做出來的紀錄） | 本人（經 `add_wish`） | 本人（只能改 `note`；分享與動態的話經 `set_wish_shared`） | 函式（軟刪除） |
| `wish_collections`、`wish_collection_items` | 本人 | 函式 | 函式 | 函式 |
| `try_laters` | 本人 | 函式（`add_try_later`，來源要看得到） | 函式 | 本人 |
| `version_comparisons` | 兩個版本的主人，而且兩人還是好友（或同一個人）、沒有封鎖 | 函式 | 函式 | 函式 |
| `photos` | 紀錄的照片跟著 `can_view_cook`；大頭貼跟著 `user_identities` | 函式（`save_cook`、`update_cook` 的 `p_photos`、`set_avatar`） | 函式 | 函式 |
| `cook_diffs` | 看得到那筆紀錄的人 | 函式（只給 `service_role`） | 同新增 | 連動 |
| `dish_change_stats` | 所有已登入的人 | 排程 | 排程 | 排程 |
| `posts` | `can_view_post` | 函式 | 函式 | 函式 |
| `comments` | 看得到那則動態、沒和留言的人互相封鎖、而且沒刪除（刪除的留言有回覆時，畫面依回覆的 `parent_comment_id` 顯示「這則留言已刪除」） | 看得到那則動態的人（經 `add_comment`；時節卡不行） | 函式（`update_comment`：留言的人本人） | 函式（`delete_comment`：留言的人、動態的作者） |
| `seasonal_cards` | 所有已登入的人，只讀已發佈的 | 函式（背景工作） | 函式（`admin`） | — |
| `seasonal_links` | 不能直接讀，只經 `seasonal_card_page` | 函式（背景工作） | 函式（`admin`） | — |
| `reactions` | 看得到那則動態的人（不含和自己互相封鎖的人的反應） | 看得到那則動態的人（經 `toggle_reaction`；時節卡不行） | — | 本人（經 `toggle_reaction`） |
| `comment_reactions` | 看得到那則留言的人（不含和自己互相封鎖的人按的） | 看得到那則留言的人（經 `toggle_comment_reaction`） | — | 本人（經 `toggle_comment_reaction`） |
| `friendships`、`friend_preferences`、`blocks` | 當事人（封鎖只有封鎖的人讀得到） | 函式 | 函式 | 函式 |
| `cook_look_invites` | 紀錄的作者；被請的人只讀 `notified_at` 有值的自己那幾列 | 函式（`save_cook`） | — | 函式（`save_cook`；發佈後不能改） |
| `friend_codes` | 只有本人（朋友、陌生人、後台都讀不到） | 函式 | 函式 | 函式 |
| `friend_code_lookups` | 沒有（只在函式裡判斷） | 函式 | — | 函式（查詢時順便清掉一天前的） |
| `friend_suggestion_dismissals`、`friend_request_declines`、`friend_request_waiting` | 沒有（只在函式裡判斷） | 函式 | 函式 | 函式 |
| `notifications` | 本人 | 函式與觸發器 | 本人（只能改已讀） | 本人 |
| `share_links` | 作者（公開頁由 `share` 函式以服務權限讀） | 函式 | 函式 | 連動 |
| `join_requests` | 公開頁的作者 | 函式（只有 `service_role`） | 函式 | 連動與每日維護 |
| 只在後端的表 | 沒有（只有 Edge Function 以服務權限經函式存取） | — | — | — |
| `dict_*` | 所有已登入的人 | — | — | — |

**祖先縮圖的 Storage**：公開讀取的 bucket `link-thumbnails`，沒有給 App 任何寫入的 policy，只有 `link` 函式（`service_role`）寫得進來。

**照片的 Storage 規則**：私有 bucket `photos`，依路徑前綴判斷。`users/{userId}/` 本人可以上傳；紀錄的照片另外開放給 `can_view_cook` 的人讀（由路徑裡的照片 ID 找到資料列再判斷）；大頭貼（`users/{userId}/avatar/`）開放給 `identity_level` 不是 `anonymous` 的人。路徑格式不對一律拒絕。

**回報截圖的 Storage**：私有 bucket `feedback`，路徑 `users/{userId}/{feedbackId}/{1..3}.webp`。本人只能上傳到自己的前綴（不能讀、不能覆寫）；只有 `admin` 函式（`service_role`）產生短效的簽名網址給後台看。手機端轉成 1600px 的 WebP 一種尺寸，每張最多 1 MB。

**公開頁預覽圖的 Storage**：私有 bucket `share-previews`，路徑 `{userId}/{ogImageId}.jpg`，只收 JPEG，每張最多 1 MB。啟用中的本人只能上傳到自己的前綴（不能讀、不能覆寫、不能刪）；只有 `share` 函式（`service_role`）確認連結有效後讀出來。

**權限的自動化測試**至少涵蓋 [02 I 節](02-features.md#i-好友可見範圍與安全)例子表的每一列（A、B、C、D、E 的關係），加上封鎖、解除好友、刪除、墓碑、草稿、只有自己。

## 五、資料庫函式（RPC）

### 發紀錄與版本（階段一）

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `save_cook` | 作者 | 新增或更新草稿（`p_id`、`p_expected_updated_at`、`p_fields`、`p_version`、`p_photos`、`p_sources`）。`p_fields` 只送有改的欄位（沒有的鍵不動，`subtitle`、`body`、`distance` 給 `null` 是清掉）：`title`、`subtitle`、`body`、`cooked_on`、`visibility`、`distance`、`wish_id`（從哪一筆想做開始的，只能是自己沒刪除的想做，否則 `wish_not_found`；`null` 是清掉）、`photo_ratio`（`tall`、`square`、`wide`，`null` 是清掉）、`not_same_dish_key`（最多 64 字，空字串存成 `null`，太長回 `invalid_argument: not_same_dish_key`；`null` 是清掉；舊版 App 不送這個鍵，照常能存）；新增時沒帶的 `cooked_on` 是使用者時區的今天、`visibility` 讀 `user_settings.default_visibility`。修改帶讀取時的 `updated_at`，不一致回 `cook_conflict`；新增重送（紀錄已經在、建立後沒動過）算成功。`p_version`：`{ id }` 接在自己現有的版本，或 `{ id, new: true, label?, branched_from? }` 建立新版本（ID 由手機產生、已經存在就略過；另開的版本要有名字、`branched_from` 一律改指向最早那個版本、而且那個版本要已經有發佈的紀錄）；草稿改接別的版本時，原本空的新版本一起刪。`p_photos` 是完整的照片清單 `[{ id, width, height, caption?, taken_at?, edit? }]`（`edit` 是還沒套用的編輯，格式見 05 `Photo`，不合格式回 `invalid_argument: photos`；清單裡的照片沒有 `edit` 這個鍵是不動它的編輯（舊版 App 不認得，不能蓋掉），`null` 是清掉；`null` 是清掉，沒有這個鍵就不動，舊版 App 照常能存；不在清單裡的刪除、新的建立、順序依清單，路徑由 ID 算出來，三個檔案都已在 Storage 才能建立，1–10 張）；`p_look_invites` 是「請朋友來看」的完整好友 ID 清單（只能是好友，否則 `invalid_argument: look_invites`；`visibility` 是 `private` 時一律清空；`null` 是不動；舊版 App 不送這個鍵，照常能存）；`p_sources` 是參考了的完整清單（`ancestor`（ID 要存在）與 `uses`（新加的只能是自己已經發佈的紀錄、`cooked_on` 不晚於這一筆、不是自己本身、最多 5 個、不重複；以前挑過的朋友的紀錄照樣保留，也可以拿掉）；`continue`（草稿才能改、最多一個、別人的已發佈紀錄而且作者看得到，否則 `source_invalid`）；`adopt` 只由發佈時產生）。`cooked_on` 不能晚於使用者時區的今天（多給一天的餘地），由 `cooks` 的觸發器檢查，`save_cook` 與 `update_cook` 都適用，否則回 `invalid_argument: cooked_on`。`p_version`、`p_photos`、`p_sources` 是 `null` 就是不動。只能改草稿（已發佈的回 `cook_not_draft`）。長度依 `app_config.text_limits` 檢查 |
| `publish_cook` | 作者 | `p_photos` 選填：編輯過的照片已經輸出成新的照片時，帶完整的清單（格式與檢查同 `save_cook`，不能帶 `edit`），和發佈在同一個交易裡換好；`null` 是不動。換好後還有照片的 `edit` 不是空的，或紀錄有 `photo_ratio` 而照片的寬高比不符（誤差超過 2%），或有照片的長邊超過 1600px，就回 `photo_edits_pending`，不發佈（舊版 App 打開選過比例或編輯過的草稿時會遇到；舊版自己開的草稿沒有 `photo_ratio`、照片也不超過 1600px，照常發佈）。檢查菜名、版本、1–10 張照片（缺的寫在錯誤的 `detail`：`title`、`version`、`photos`，錯誤是 `cook_incomplete`）。版本的第一筆發佈時算版本的衍生欄位：`dish_id` 用 `private.match_dish(title)` 比對字典（正規化後完全相同；對到淘汰的跟著 `replaced_by`；`dish_matched_by = 'dictionary'`），對不到再用 `private.match_dish_suffix(title)`（`dish_matched_by = 'suffix'`，背景整理可以改），另開的版本從原本的帶過來；場地 `venue_user_id` 是自己。階段二起：第一筆的 `continue` 來源決定 `continued_from_cook_id` 與 `venue_user_id`，接在已經有紀錄的版本後面時 `continue` 改記成 `adopt`；發佈時看不到的 `continue`、`uses` 來源（刪除、變墓碑、解除好友、封鎖）直接拿掉，不擋發佈，同一個交易建 `posts`、送通知（`continued_your_cook`、`adopted_your_cook`）（通知在 2-07 一起建立）；`cook_look_invites` 裡每一位，還是好友、沒有封鎖、`can_view_cook` 為真、沒設 `mute_look_invites`、沒關掉 `look_invite` 這一類的，建 `look_invite` 通知（不合併）並記 `notified_at`、送「有新的分享」訊號；階段三起 `adopt` 帶的下次試試改成 `adopted`。填 `published_at`；草稿的 `wish_id` 有值時把那筆想做的 `cooked_cook_id` 設成這筆（想做已刪除或找不到就略過、照常發佈，不丟錯誤）；已經發佈的重送直接回傳。最後呼叫 `private.enqueue_organize_cook`（發佈時立刻可以領）。回傳 `jsonb`：紀錄的欄位原樣展開，多一個 `moment`（02 A〈發佈後的慶祝與做菜的時刻〉，只在這次發佈判斷，重送回 `null`）：`continued`（帶了朋友的接著做來源，發佈後記成 `continue` 或 `adopt` 都算，每一次都算；帶朋友的 ID、暱稱與那筆的代表照；掛了想做時那則想做照樣標成做過了）、`wish_done`（掛的想做之前沒有發佈的紀錄；帶想做的建立時間、縮圖來源、來源朋友的 ID 與暱稱和來源種類）、`second_time`（這個版本發佈、沒刪除的紀錄剛好 2 筆；帶第一筆的 `cooked_on` 與代表照），依這個順序只回一種；都不是回 `null`。朋友的名字照 `identity_level` |
| `look_invite_suggestions` | 本人 | 「請朋友來看」面板裡要排最上面的朋友（02 K〈請朋友來看〉）：`p_cook_id`（這篇草稿，要是自己沒刪除的；沒給或不是自己的就只看 `p_wish_id`）、`p_wish_id`（草稿掛的想做，只能是自己沒刪除的；沒給就用草稿的 `wish_id`）；兩個都沒有有效的就不回任何列。回 `(friend_id, reason)`，只回好友。`reason`：`source`（想做來自他分享的想做）、`also`（也想做：他分享到動態、`can_view_post`、還沒做過（沒有 `done_at`、寫出的紀錄不在）的想做，而且和這篇或掛的想做是同一道菜）；兩個都符合只回 `source`。同一道菜用 `private.match_pairs`；草稿沒有 `match_items`，當場用菜名、這篇與版本的來源、掛的想做組一筆。已經做過的朋友（他的已發佈紀錄裡有同一道菜，而且呼叫者看得到）不回。舊版 App 只傳 `p_wish_id` 照常能用 |
| `update_cook` | 作者 | 發佈後補寫：`p_fields`（`title` 不能清空、`subtitle`、`body`、`cooked_on`、`visibility`、`distance`、`photo_ratio`）、`p_sources`（參考連結與「用了」的完整清單，規則同 `save_cook`；朋友的來源（`continue`、`adopt`）不能改）與 `p_photos`（完整的照片清單，格式與路徑規則同 `save_cook`，不能帶 `edit`；帶了照片或改了 `photo_ratio` 時，照片要符合比例、長邊不超過 1600px（沒選過比例的紀錄也檢查長邊），否則 `photo_edits_pending`，發佈後至少 1 張、最多 10 張，否則 `cook_incomplete`／`photo_limit_reached`；別人的照片 ID 回 `photo_id_taken`；`null` 是不動，舊版 App 不帶也能存）；文字、來源、照片在同一個交易裡一起存好。一定要帶 `updated_at`，不一致回 `cook_conflict`（只改照片也會更新 `updated_at`，兩個畫面同時存，後存的被擋）。拿掉的照片只刪資料列，檔案留給每週的孤兒照片檔掃描；不改 `published_at`、`edited_at`（只改照片不算補寫文字），動態上的位置不變。菜名或文字改了才填 `edited_at`、把 `cook_diffs.stale` 設成真，並呼叫 `private.enqueue_organize_cook`（延後 5 分鐘，同一筆只排一個）；階段二起同步更新 `posts`。已刪除、墓碑、草稿回 `cook_not_editable` |
| `star_cook` | 作者 | `p_version`、`p_cook`（不帶或 `null` 是拿掉星）；紀錄要屬於這個版本、已發佈、沒刪除（否則 `cook_not_in_version`） |
| `set_version_label` | 作者 | 改版本名稱（去頭尾空白；空字串或 `null` 是拿掉名稱）；另開的版本不能改成空的（`version_label_required`） |
| `discard_draft` | 作者 | 丟棄草稿（`p_id`、`p_expected_updated_at`）：只刪還是草稿的紀錄，已經發佈的（含最近刪除）回 `cook_not_draft`；帶了 `updated_at` 而不一致回 `cook_conflict`。刪法和 `delete_cook` 刪草稿相同。草稿畫面與草稿列表都用這個。30 天沒修改的由每日維護刪（`private.purge_stale_drafts`） |
| `delete_cook`、`restore_cook` | 作者 | 已發佈的紀錄軟刪除與復原（`app_config.soft_delete_retention_days` 內才能復原，否則 `cook_not_restorable`；重送沒有影響）；階段二起 `posts` 一起隱藏與恢復。**草稿直接真正刪除**（不進最近刪除）：照片資料列由觸發器一起刪，沒有其他紀錄的新版本也一起刪 |
| `my_dishes` | 本人 | 我的菜：只算已發佈、沒刪除的紀錄，依 `coalesce(dish_id, branched_from_version_id, id)` 分組（`group_key`）。每組回傳：`dish_name`（字典的菜名，對不到是空的）、代表照（標星那一筆的第一張，沒有星就是最近一筆；`cover_cook_id`、`cover_photo_id`、`cover_thumb_path`）、最近一次（`last_cook_id`、`last_cooked_on`、`last_title`）、`first_cooked_on`、`cook_count`、各版本 `versions`（`version_id`、`label`、`name`＝label，沒有就用標星那筆的菜名，沒有星就用最近一筆的菜名、`starred`、`cook_count`、`branched`）。依最近一次由新到舊 |
| `version_history` | 看得到的人 | 成長紀錄：一個版本已發佈、沒刪除的紀錄（`can_view_cook`），依 `cooked_on` 由新到舊；每筆帶副標題、代表照（第一張）與張數、是不是標星、`sources`（階段一只有連結的卡片欄位；階段二起朋友的名字經 `identity_level`）、`diff`（`cook_diffs` 的標籤 `labels`、`ai_distance`、`stale`；還沒整理出來是 `null`） |
| `cook_uses` | 看得到那一筆的人 | `p_cook_id`。回傳一筆紀錄的「用了」（`direction = 'uses'`，依加入順序）與反向的「用在」（`'used_in'`，只列已發佈、沒刪除、看得到的，新的在前，最多 100 筆）；每列有 `source_id`、`cook_id`、`title`、`subtitle`、`cooked_on`、`thumb_path`、`is_deleted`（來源已刪除、墓碑或整筆刪除時是真，菜名與日期給 null）。看不到的來源不列 |
| `cook_page_extras` | 看得到那一筆的人 | 一筆紀錄頁要的其餘資料一次回傳（`jsonb`，看不到或不存在回 `null`）：`p_cook_id`。內容：`author_id`、`author_name`、`version_id`、`sources`（`cook_sources` 的列加 `ancestors`）、`origin`（第一個 `continue`／`adopt` 來源：`kind`、`source_cook_id`、`visible`、`title`、`author_id`、`author_name`；來源那一筆或作者暱稱看不到時 `visible` 是 false，菜名與名字是 null）、`uses`（同 `cook_uses`）、`history`（同 `version_history`）、`my_wish`（同 `cook_my_wish`）、`my_cooked`（同 `cook_my_cooked`）。SECURITY INVOKER：直接讀的表照 RLS，其餘呼叫原有的函式，不新增任何權限；前端進頁時和紀錄、照片同時讀，省掉原本一段接一段的等待 | 二 |
| `suggest_dish_names` | 已登入的人 | `p_query`、`p_limit`（預設 5）。發紀錄打菜名時的建議：輸入照 `match_terms` 的規則正規化後，先列自己已發佈、沒刪除的紀錄裡包含它的菜名（最近做的在前），再列 `match_terms` 包含它的字典菜（回傳 `dishes.name`，短的在前，不含淘汰的）；去掉重複。只做包含比對，`%`、`_` 當一般字元 |
| `dish_name_in_text` | 已登入的人 | `p_text`。收進想做時從祖先的標題找菜名：正規化後，找出 `match_terms` 有哪一個詞出現在文字裡，取最長的那個詞的字典菜，回傳 `dishes.name`；沒有就回 `null`。不含淘汰的，不叫 AI |
| `avatar_paths` | 已登入的人 | 一次讀好幾個人的大頭貼縮圖路徑：`p_user_ids`（一次最多 100 個，多的忽略）；回傳 `user_id`、`thumb_path`；沒有大頭貼或看不到的人不在結果裡。`SECURITY INVOKER`，可見範圍照 `photos` 的 RLS（本人、`can_see_identity`、我邀請的人）；前端同一瞬間要的好幾個頭像合成一次請求 |
| `set_avatar` | 本人 | 換大頭貼：400px 的檔案要已經在 `users/{userId}/avatar/`；同一個交易刪掉舊的頭像資料列。傳 `null` 拿掉大頭貼 |
| `draft_expiry` | 登入的人 | 回傳 `app_config` 的 `draft_retention_days` 與 `draft_expiry_not_before`；草稿列表用它算哪一天之後會刪：`updated_at` 加保留天數（30）和 `draft_expiry_not_before` 取比較晚的 |
| `deletion_retention_days` | 登入的人 | 回傳 `app_config.soft_delete_retention_days`（App 不能直接讀 `app_config`），最近刪除用它算到期日 |
| `text_limits` | 登入的人 | 回傳 `app_config.text_limits`（App 不能直接讀 `app_config`），多行輸入框用它取字數上限（`body`、`wish_note`、`wish_share_text`），清單名稱的輸入框取 `wish_collection_name` |

### 想做與下次試試

| 函式 | 誰能呼叫 | 做什麼 | 階段 |
|------|---------|-------|---|
| `add_wish` | 本人 | 收進想做：`p_id`、`p_title`（必填）、`p_note`、`p_ancestor_id`、`p_dish_id`、`p_source_cook_id`（朋友的紀錄要看得到、不是自己的，階段一沒有好友所以都被拒絕）；`p_source_wish_id`（階段二，選填：朋友已分享、看得到、不是自己的想做，否則 `source_invalid`；舊版 App 不送照常能存）；`dish_id` 沒給就從來源紀錄的版本帶；還是沒有就照菜名比對（`private.match_dish`，再來 `private.match_dish_suffix`），不叫 AI。來源版本之後有了一道菜時，想做改成跟著它。新增重送（ID 已經是自己的）直接回傳。`p_collection_ids`（2-36，選填）：一起放進這些清單，每個都要是自己沒刪除的清單，否則 `collection_not_found`，整筆不存；舊版 App 不送照常能存。階段二起加 `p_shared`、`p_share_text`（動態的話，長度依 `text_limits.wish_share_text`）：分享的建 `posts`，有來源紀錄時通知作者（`wish_your_cook`）（通知在 2-07 一起建立） | 一（分享與通知：二） |
| `wish_companions` | 已登入的人 | 一則想做的「也想做」與「做過」名單（`p_wish_id`）：呼叫者要是作者或看得到這則分享的想做，否則回零列。同一道菜用 `private.match_pairs`、只算已分享、同一人只算一次見 05 Wish；名字照身分規則（朋友的朋友匿名、封鎖的不列），不含呼叫者自己，也不含來源紀錄（`source_cook_id`，呼叫者看得到時）的作者，作者是呼叫者時 `you_also`、`you_cooked` 都是 false；做過的帶看得到的那筆紀錄 ID。`feed_page`、`post_card` 的 `wish` 與想做清單只多回 `also_count`、`cooked_count`、各一位可以顯示的名字（`also_name`、`cooked_name`）、最多三位疊頭像用的 `also_user_ids`、`cooked_user_ids`，最多兩個名字的 `also_names`、`cooked_names`，看的人自己的 `you_also`、`you_cooked`，以及自己是否已有同一個來源的（`already_mine`；`match_pairs` 的 `by_source`、沒刪除的想做，不管有沒有分享），名單點了才呼叫這個函式；一頁的人數由 `private.wish_social` 一次算完（內部的 `match_pairs` 找同一道菜、`wish_companion_rows` 照可見範圍與身分規則列人） | 二 |
| `my_wish_list` | 本人 | 想做頁的整份清單，一次讀完：自己沒刪除的想做（新的在前），每一則帶 `wish`、`ancestor`（連結的祖先）、`cooked` 與 `source`（做出來的、來源的紀錄：菜名、日期、是不是自己的、看得到的名字、縮圖；看不到或刪除了是空的）、`companions`（欄位和 `wish_list_social` 相同） | 二 |
| `wish_list_social` | 本人 | 想做清單的「也想做」「做過」：`p_ids`（自己的想做 ID，一次最多 200 則，超過回 `invalid_argument: p_ids`）；別人的與已刪除的略過不回。欄位與 `feed_page` 的 `wish` 相同（不含 `already_mine`；自己的想做沒有 `you_*`），由 `private.wish_social` 計算 | 二 |
| `cook_my_cooked` | 已登入的人 | 朋友的一筆紀錄頁用：`p_cook_id`；呼叫者要看得到那筆紀錄、而且不是自己的，否則回零列。規則見 02 C〈紀錄上的「你也做過這道」〉：呼叫者自己發佈、沒刪除的紀錄，加上做過了的想做（標成做過了，或寫出的紀錄還在），對得到同一道菜（`private.match_pairs`）、`from_this`（我的紀錄的 `continue` 來源是這筆）、`from_mine`（這筆的 `continue` 來源是我的紀錄）。回 `relation`（`from_mine` 優先，再 `from_this`，再 `same_dish`）、`last_kind`（`cook` 或 `wish`）、`last_id`、`last_on`（最近一筆的日期；只標成做過了的想做用台北日期）、`multiple`（不只一筆；只回有沒有，不回次數）。邏輯在 `private.cook_my_entries`（一批紀錄各自對得到哪幾筆）與 `private.cook_my_cooked`，`feed_page` 共用（`cook.my_cooked`），一次算完一頁；不新增資料表與欄位 | 二 |
| `cook_also_cooked_list` | 已登入的人 | 動態紀錄卡「也做過這道」的名單面板：`p_cook_id`、`p_before_on`、`p_before_id`、`p_limit`（預設 20，最多 50）；好友（看的人的直接好友、封鎖的不算、不含卡片作者與這張卡接著做的來源作者）做過同一道菜（`private.match_pairs`）、已發佈且可見範圍是好友的每一筆，加上自己的每一筆（`private.cook_my_entries`），新的在前。回 `who`（`friend` 或 `you`）、`user_id`、`display_name`（自己是 null）、`entry_kind`、`entry_id`、`title`、`on_date`、`thumb_path`、`has_more`；看不到那張卡回零列。好友紀錄的可見判斷直接寫條件（好友的已發佈紀錄 = 可見範圍是好友），和 `can_view_cook` 對好友的規則一致，`feed_page` 一頁 20 張卡 × 50 位好友時不用逐筆呼叫函式；不新增資料表與欄位 | 二 |
| `cook_my_cooked_list` | 已登入的人 | 「你也做過這道」的面板：`p_cook_id`、`p_before_on`、`p_before_id`、`p_limit`（預設 20，最多 50）；新的在前，回 `entry_kind`、`entry_id`、`title`、`on_date`、`thumb_path`（紀錄的代表照小圖；只標成做過了的想做是 null）、`has_more`；看不到那筆紀錄回零列 | 二 |
| `cook_my_wish` | 已登入的人 | 朋友的一筆紀錄頁用：`p_cook_id`；呼叫者要看得到那筆紀錄（`can_view_cook`）、而且不是自己的，否則回零列。規則見 02 C〈紀錄上的「你也想做」〉：只看呼叫者自己沒刪除、還沒做過（沒有 `cooked_cook_id`、沒有只標成做過了）的想做；`relation` 是 `from_this`（想做的 `source_cook_id` 是這筆）、`same_dish`（來源相同）或 `same_name`（菜名或字典對到，來源不同或沒有來源：紀錄頁仍放「我也想做」；舊版 App 當成 `same_dish`）；有好幾則時照這個順序優先，再取 `created_at` 最近的。回 `wish_id`、`relation`、`added_at`。邏輯在 `private.cook_my_wish(p_viewer, p_cook_ids)`，`feed_page` 共用，一次算完一頁，不對每筆各查一次；不新增資料表與欄位 | 二 |
| `set_wish_shared` | 本人 | 之後才分享、取消分享、改動態的話：`p_id`、`p_shared`、`p_share_text`（沒給就沿用原本的）；建立 `posts` 或把它改成 `private`，取消分享時動態的話保留；第一次分享才通知 | 二 |
| `delete_wish`、`restore_wish` | 本人 | 軟刪除與復原（保留期限內才能復原，否則 `wish_not_restorable`） | 一 |
| `mark_wish_done`、`unmark_wish_done` | 本人 | 先標成做過了（寫入 `wishes.done_at`，已標過保留原時間）與復原；只能改自己、沒刪除的想做，否則 `wish_not_found` | 二 |
| `create_wish_collection` | 本人 | 建立清單：`p_id`（手機產生）、`p_name`（去掉前後空白，1–20 字，否則 `invalid_argument: name`；和自己沒刪除的清單同名回 `collection_name_taken`）；新增重送（ID 已經是自己的）直接回傳 | 二 |
| `rename_wish_collection` | 本人 | 改名：`p_id`、`p_name`，檢查同上；不是自己沒刪除的清單回 `collection_not_found` | 二 |
| `delete_wish_collection`、`restore_wish_collection` | 本人 | 軟刪除與復原（只為了提示上的復原，不進最近刪除）；保留期限內才能復原，否則 `collection_not_restorable`；復原時已經有同名的清單回 `collection_name_taken` | 二 |
| `update_wish_collection_items` | 本人 | 加進、拿掉清單裡的想做：`p_collection_id`、`p_add`、`p_remove`（想做 ID，各最多 200 則，超過回 `invalid_argument`）；清單要是自己沒刪除的（否則 `collection_not_found`），想做要是自己的（別人的、不存在的回 `wish_not_found`，整批不做）；已經在的再加、不在的再拿掉都算成功（「加入清單…」按完成、「從這個清單拿掉」與它的復原、「從想做挑…」都用這一個）。回傳 `added`、`removed` 實際改了幾則 | 二 |
| `my_wish_collections` | 本人 | 想做頁的清單區塊：自己沒刪除的清單，照「清單的 `created_at` 與裡面沒刪除的想做最後加入時間較新的那個」排（新的在前），每個帶 `id`、`name`、`open_count`（還沒做）、`done_count`（做過了：`cooked_cook_id` 或 `done_at` 有值）、`cover_wish_ids`（最近加入清單的 4 則，縮圖由前端照想做卡片的取法）；刪除的想做不算、不當封面。App 手上已經有完整的想做清單時，數量與封面照想做頁的篩選在前端算（做過了的定義和篩選相同），這兩欄是給沒有清單資料的地方用。清單頁的想做直接讀 `wishes` 加 `wish_collection_items` 篩選（RLS 只有本人），分頁和想做頁相同；一則想做在哪些清單也直接讀 `wish_collection_items` | 二 |
| `add_try_later`、`dismiss_try_later` | 本人 | 下次試試：來源要看得到、不是自己的；`p_change_key` 選填（從比較的差異標籤按的，要在那組比較的改動裡，`label` 由函式從比較抄過來）；`dish_id`、`version_id` 由函式帶；通知來源作者（`try_later_your_cook`） | 三 |
| `comparison_for_cook` | 已登入的人 | 看一筆紀錄時：如果看的人有同一道菜的版本、而且有算好的比較，回傳差異標籤（方向已經換成「比你…」）與兩筆紀錄的 ID；沒有就回空 | 三 |
| `pending_try_laters` | 本人 | 發紀錄時該問的：同一個版本或同一個 `dish_id`、進行中的 | 三 |

### 社群（階段二）

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `feed_page` | 已登入的人 | 朋友的動態：候選由 `private.feed_candidates` 取（和 `feed_status`、`mark_feed_seen` 共用，三者看的範圍才一樣）：先取好友清單（排除不看動態的），再取作者或場地是他們、`can_view_post` 的動態；自己的動態也一起列（只有自己看的紀錄也列）；用 `(published_at, id)` 游標分頁，再依 [03〈排序與挑時機〉](03-ai-design.md#排序與挑時機程式的規則)的規則在同一頁裡調整順序（呼叫者的 `user_settings.feed_order` 是 `time` 時不調整，只照 `published_at desc, id desc`；兩種排序共用同一種游標，因為排序只發生在一頁之內）；回傳的欄位依 `kind` 分開（`cook`、`wish`），帶作者暱稱與 `has_more`；`cook` 的 `from_wish` 表示這筆是從某則想做做出來的（自己的紀錄一律給，朋友要那則想做還分享在動態上、`can_view_post` 才給）；`cook` 多回 `from_wish_title`（想做那一筆的菜名，和 `from_wish` 同一個條件）；`wish` 多回來源的作者（`source_wish_author_id/name`：從哪一則朋友的想做收進來，看得到那則才給；`source_cook_author_id/name`：從哪一筆朋友的紀錄收進來，看得到那筆才給；由 `private.wish_origin` 算，`post_card` 相同），動態標題才寫「也想做阿美想做的 薑母鴨」（想做來源）或「想做 阿美的薑母鴨」（紀錄來源）；`cook` 多回 `invited_me`（作者發佈時請我來看、而且有送出通知，見 `cook_look_invites`）；`cook` 多回 `continued`（接著做的來源：`cook_id`、`author_id`、`author_name`、`title`；`can_view_cook` 看得到、`identity_level` 不是匿名才給，否則 `null`）；朋友的 `cook` 多回 `my_wish`（呼叫者有沒有對得到的想做：`wish_id`、`relation`（`from_this` 或 `same_dish`）、`added_at`；沒有或自己的紀錄是 `null`；由 `private.cook_my_wish` 算）；朋友的 `cook` 另外多回 `friends_cooked`（看的人的直接好友也做過同一道菜或同一個網址：`count`、最近兩位的名字 `names`、最多三位的 `user_ids`；沒有是 `null`；由 `private.cook_friend_cooked` 一頁算完，不對每張卡各查一次）；`wish` 多回 `also_names`、`cooked_names`（各最多兩個名字）、`you_also`、`you_cooked`（看的人自己；作者本人是 `false`）；每列多回 `avatars`（這張卡片上的人的大頭貼路徑：`user_id` → 縮圖路徑，沒有大頭貼或看不到是 `null`；人是作者、`friends_cooked.user_ids`、`wish` 的 `also_user_ids`、`cooked_user_ids`；整頁由 `private.avatar_map`（`SECURITY DEFINER`，明確套用和 `avatar_paths` 相同的規則）一次查完）。紀錄的 `first_share`：作者是我的好友、這筆是他最早一筆 `visibility = friends` 且沒刪掉的料理紀錄（讀取時算，走 `posts_author_feed`） |
| `feed_recap_peek`、`mark_feed_recap_seen` | 本人（啟用中） | 動態的近況卡片（02 G〈近況卡片〉）。`feed_recap_peek()` 只讀（`stable`，不鎖、不寫）：沒看過的朋友紀錄（`posts.kind = 'cook'`、`published_at` 晚於 `user_settings.feed_recap_seen_at`、作者是沒有「不看動態」也沒有封鎖的好友、紀錄已發佈、場地是好友、沒刪除也沒清除）有 6 則以上（`private.feed_recap_data` 裡的常數）時回 `{ authors, cooks }`：`authors` 是這些紀錄的作者（`id`、`name`，最新的在前）；`cooks` 是最新的 6 筆（`cook_id`、作者、菜名、照片），否則回 `null`；`feed_recap_seen_at` 還是空的（新使用者）也回 `null`。好友與封鎖在作者這一層一次判斷，不對每一則紀錄呼叫 `can_view_post`（1,600 則時 200 ms → 1.5 ms）。`mark_feed_recap_seen()` 把 `feed_recap_seen_at` 設成 `now()`（沒有 `user_settings` 列就補一列），App 在卡片或「沒有卡片」的結果畫在動態上之後才呼叫，同一份結果只呼叫一次；只能記自己的。權限都是本人（啟用中）、不給 `anon` |
| `feed_status`、`mark_feed_seen` | 本人（啟用中） | 底部列 Home 的新動態紅點與「有新的分享」（02 G〈新動態紅點〉）。`feed_status()` 只讀（`stable`），回一列：`latest_post_id`、`latest_published_at`（動態最新的一則，含自己的）、`has_new`（有沒有比看到的位置新、作者不是自己、`can_view_post` 的動態）、`seen_published_at`、`seen_post_id`（看到哪裡；還沒記過是空的，這時 `has_new` 是 `false`）。`mark_feed_seen(p_post_id)`：還沒記過時只記起點（`now()`＋最大的 UUID），之後發佈的才算新的；記過之後只收「候選裡、作者不是自己、`can_view_post`、比目前位置新」的貼文，位置取那一則的 `(published_at, id)`，其他情況什麼都不做。候選 `private.feed_candidates(p_user, 游標)` 不給 App 呼叫 |
| `feed_recap`（舊） | 本人（啟用中） | 前一版 App 還在用，之後的版本拿掉。沒看過的朋友紀錄（`posts.kind = 'cook'`、`published_at` 晚於 `user_settings.feed_recap_seen_at`、作者是沒有「不看動態」的好友、`can_view_post`）有 6 則以上（函式裡的常數）時回 `{ authors, cooks }`：`authors` 是這些紀錄的作者（`id`、`name`，最新的在前）；`cooks` 是最新的 6 筆（`cook_id`、作者、菜名、照片），否則回 `null`。不管有沒有回卡片，都把 `feed_recap_seen_at` 設成 `now()`（沒有 `user_settings` 列就補一列）；欄位原本是空的回 `null`。呼叫一次就算看過，App 不要重複呼叫 |
| `toggle_reaction` | 看得到動態的人 | 按或取消一種反應 |
| `toggle_reaction` | 看得到動態的人 | 按或取消一種反應；第一次按（這個人對這則動態從沒通知過）時通知動態的作者（`reaction`，依 `notification_merge_minutes` 合併進還沒讀的同一則）；自己按自己的、有封鎖、作者看不到、作者關掉這一類時不通知（關掉期間不記下，打開之後再按仍會通知） |
| `post_card` | 已登入的人 | 單一動態頁：一則分享的想做或一張歡迎卡片，欄位和 `feed_page` 的 `wish`、`member_joined` 相同；看不到（刪除、不分享了、封鎖）、不存在、是紀錄都回零列（畫面顯示「這則動態看不到了」） |
| `add_comment` | 看得到動態的人 | 回覆只能一層、要在同一則。留言通知動態的作者（`comment`）；回覆依序通知被回覆的人（`comment_reply`）、回覆過同一串而且還有沒刪除的回覆的人（`thread_reply`）、動態的作者（`comment`），每人最多一則、取第一個符合的。都依 `notification_merge_minutes` 合併進還沒讀的同一則；不通知自己、互相封鎖的、看不到動態的；和開那一串的人互相封鎖的不收 `thread_reply`。`thread_reply` 的開關看 `comment_reply` |
| `update_comment` | 留言的人本人（動態的作者也不行） | 只改 `text`（去空白；空白、超過字數上限照新增時擋）；已刪除或看不到的留言回 `comment_not_found`，別人的回 `comment_forbidden`；不發通知、不動 `created_at`、不留版本記錄 |
| `delete_comment` | 留言的人；動態的作者 | 軟刪除，記 `deleted_by` |
| `toggle_comment_reaction` | 看得到那則留言的人 | 按或取消留言的愛心；留言已刪除、和留言的人互相封鎖時擋下。第一次按（這個人對這則留言從沒通知過）時通知留言的人（`comment_reaction`，依 `notification_merge_minutes` 合併進同一則動態還沒讀的那則）；自己按自己的、留言的人看不到那則動態、關掉「留言與回覆」時不通知 |
| `comment_reactors` | 看得到那則留言的人 | 一則留言按愛心的人，照身分規則回傳（和 `post_reactors` 一樣） |
| `comment_hearts` | 登入的人 | 一則動態底下每則留言的愛心數、自己有沒有按、料理紀錄底下這一則的主人有沒有按（`by_host`，第一層是紀錄的作者、回覆是第一層留言的人，留言面板用）；用呼叫者的權限執行，看不到的留言、互相封鎖的人按的不算 |
| `post_social` | 登入的人 | 一批動態（最多 50）的反應（種類、人數只用來排序、自己有沒有按）、`reactor_count`（按了反應的人數，同一個人按幾種都算一人）、留言數、`preview_comments`（卡片上的留言預覽：最多 2 則，挑法見 02 G 節〈卡片上的留言〉；每則有 id、文字、時間、愛心數、照身分規則算好的顯示名字）；舊版 App 用的 `latest_comment` 保留一版；SECURITY DEFINER，明確套用和 RLS 相同的規則（每則動態判斷一次看不看得到、封鎖名單先算一次），看不到的動態與互相封鎖的人不算進去；改反應、留言、留言愛心、暱稱的可見規則時要一起改，`99_post_social_same_as_rls.sql` 會比對；動態每載入一頁就用一次呼叫讀整頁；其他列表與單一動態頁仍是一則讀一次 |
| `post_reactors` | 看得到動態的人 | 一則動態的反應名單（「誰按了」）：每筆按下的反應一列（`kind`、`created_at`），帶 `person`（這份名單裡同一個人的編號，依第一次按的時間排，只在這次呼叫內有意義）與 `level`：`self`（自己）、`named`（`identity_level` 是好友或朋友的朋友，帶 `user_id` 與暱稱）、`anonymous`（更遠的人，`user_id` 與暱稱都是空的，只能顯示「一位朋友的朋友」）；和呼叫者互相封鎖的人不回傳；看不到這則動態回 `post_not_found`（`P0002`） |
| `my_friends` | 已登入的人 | 好友清單：`friend_id`、暱稱、`muted`（我有沒有設不看動態）、`look_muted`（我有沒有設不收他的請你來看）、`latest_cook_title`（好友最新一筆我看得到的已發佈紀錄的菜名；不給日期與次數）；`avatar_path`（好友的大頭貼縮圖路徑，沒有是 `null`，由 `private.avatar_map` 算）；新加的在前 |
| `my_friend_cards` | 已登入的人 | 「我和朋友」頁的朋友卡片（02 I〈朋友卡片〉），一位好友一列，已排好順序：`friend_id`、`display_name`、`bio`、`avatar_path`、`muted`、`look_muted`、`lines`、`joined_at`（加入煮啥的時間，沒寫自我介紹時顯示）。只列 `can_open_person` 的好友（封鎖、停用的不列）。`lines` 是 0～2 行有順序的 `jsonb` 陣列，是他最近的兩件事（看得到的已發佈紀錄、分享中的想做），照他那一邊的時間排，兩行用 `private.match_pairs` 比不是同一道菜（只拿第 1 行那一筆去比，第 2 行是不同道的下一筆）。每行有 `kind`（和我有關時是 `shared_dishes` 的四種，否則 `cooked`、`wants`；只看這一行的這一筆，我這邊算我全部的紀錄與想做，做過優先於想做）、`dish_name`（他那一筆的菜名）、`their_cook_id`／`their_wish_id`、`my_cook_id`／`my_wish_id`（和那一筆同一道的我最近一筆，和我無關時沒有）、`their_thumb_path`／`their_thumb_url`、`my_thumb_path`／`my_thumb_url`（第一張照片的路徑，沒有照片才給祖先的縮圖網址）、`at`（他那一筆的時間：發佈、標成做過了、分享到動態）。他寫出的紀錄看不到時只給那則想做，不給紀錄的 ID 與時間。不回備註 |
| `my_friend_requests` | 已登入的人 | 收到的、還沒確認的好友邀請：邀請 ID、對方、暱稱（和我有封鎖的不列）、`mutual_ids`、`mutual_names`、`more_mutuals`（見 `private.mutual_friends`；沒有共同好友時是空的陣列）。底部列的紅點每分鐘查一次，沒有邀請時不算共同好友。有還沒接受的邀請時，兩邊都看得到對方的暱稱與頭像（`can_see_identity`） |
| `my_sent_friend_requests` | 已登入的人 | 送出、還在等回覆的好友邀請：對方、暱稱（和我有封鎖的不列）、`mutual_ids`、`mutual_names`、`more_mutuals`（同 `my_friend_requests`；被刪除後照常給），新的在前。包含還沒確認的邀請，加上 `friend_request_waiting` 裡還沒過期的：邀請被刪除（`respond_friend_request` 寫入，任何來源都寫）或照常回已送出但沒有建立（`send_friend_request`）的，繼續列 30 天。成為好友、對方反過來邀請、封鎖時由觸發器清掉。這段期間送的人仍看得到對方的暱稱與頭像（`can_see_identity`） |
| `my_blocks` | 已登入的人 | 封鎖清單（含暱稱；封鎖之後看不到對方的公開身分，所以名字由這個函式給） |
| `my_friend_code`、`regenerate_friend_code` | 本人 | 好友代號：存在 `friend_codes`（每人一列，RLS 只讓本人讀自己的，寫入只經這兩個函式），沒有就產生，撞號就重抽；重新產生時舊的立刻失效，已經送出的邀請不受影響 |
| `find_by_friend_code` | 已登入的人 | 用完整的代號找人（去掉空白、轉大寫後完全相同才算）：`ok`（附 `user_id`、暱稱、頭像）、`self`、`friends`、`pending_sent`、`pending_received`、`not_found`（代號不存在、已換新、對方停用、有封鎖，一律 `not_found`，不讓人從結果猜出封鎖）、`rate_limited`（每人每小時 20 次，記在 `friend_code_lookups`，不存查的代號） |
| `send_friend_request_by_code` | 已登入的人 | 用代號送好友邀請：再查一次代號（不信任手機給的 `user_id`），建立 `pending`（`via = 'friend_code'`）並通知對方（`friend_request`，同一個人只留最新一則）；對方已經邀請過我時直接成為好友（`befriended`）。結果代碼和 `send_friend_request` 一樣，`not_found` 時不留下任何資料；不受「30 天內被刪除過」的限制 |
| `friend_suggestions` | 已登入的人 | 可能認識的人，最多 10 位：`user_id`、暱稱、最多兩位共同好友的 `mutual_ids` 與 `mutual_names`、`more_mutuals`（還有沒有更多共同好友，畫面寫「等人」，不給人數）；呼叫的人好友不到 5 位時（`private.has_few_friends`）1 位共同好友就列，滿 5 位至少 2 位（停用的不算）；依共同好友數、再依加入時間（新的在前）排序（人數不回傳）。本體是 `private.friend_suggestion_rows(p_user, p_limit)`，和 `suggestion_card` 共用。對方 `suggest_me` 關掉就不列；呼叫的人 `show_suggestions` 關掉時回空。排除規則見 05 `FriendSuggestionDismissal` |
| `send_friend_request` | 已登入的人 | 對朋友的朋友直接送好友邀請：建立 `pending`（`via = 'suggestion'`）並通知對方（`friend_request`，同一個人只留最新一則）；對方已經邀請過我時直接成為好友。結果代碼（`requested`、`befriended`、`already_friends`、`already_requested`、`self`、`invalid`）；不是朋友的朋友、有封鎖、對方停用回 `invalid`。30 天內被對方刪除過時回 `requested` 但什麼都不做；對方 `suggest_me` 關掉時同樣回 `requested` 但什麼都不做；自己送出、還沒被確認的邀請超過 20 個時回 `too_many_pending` |
| `dismiss_friend_suggestion` | 已登入的人 | 「可能認識的人」按「不認識」；重複按不會出錯 |
| `mutual_friends_preview` | 已登入的人 | 個人小卡的「阿美、阿華的朋友」：最多兩位共同好友的暱稱、`more_mutuals`（還有沒有更多，畫面寫「等人」，不給人數）。停用的、和任一方有封鎖的共同好友不列。只對朋友的朋友回：好友、自己、彼此有封鎖、對方帳號停用、沒有可以列的人都回零列 |
| `person_page` | 好友 | 朋友的頁面的頂端：暱稱、一句自我介紹、`muted`（我有沒有設不看動態）、`look_muted`；頭像另外拿。不是好友（含朋友的朋友）、彼此有封鎖、帳號停用都回零列，畫面改開個人小卡或點不開 |
| `person_dishes` | 好友 | 朋友的頁面「做過的」：和 `my_dishes` 同一種分組與欄位，但只算這個人已發佈、沒刪除、呼叫者 `can_view_cook` 的紀錄；封面是標星那一筆（看不到時用看得到的最近一筆）。不是好友回零列 |
| `person_wishes` | 好友 | 朋友的頁面「想做」：這個人分享到動態、看得到的想做一頁（游標同上，欄位和 `feed_page` 的 `wish` 相同，互動另外用 `post_social`、`wish_companions`）。不分享的想做、清單不回。不是好友回零列 |
| `shared_dishes` | 好友 | 朋友的頁面「我們之間」：每道菜一列，`kind`（`both_cooked`、`i_cooked_they_want`、`they_cooked_i_want`、`both_want`）、菜名、他的那一筆與我的那一筆（`cook_id` 或 `wish_id`、縮圖）。同一道菜：他的一筆和我的一筆用 `private.match_pairs` 兩兩比，對不到的不列；不照一道菜分組，因為和中間那筆都像的兩筆，來源可能不同。`dish_key` 是這一對的 ID（當 React 的鍵值與游標用），菜名是他那一筆的。寫出的紀錄刪掉了、又沒標成做過了的想做算還想做；寫出的紀錄看得到時給那筆紀錄。他那一邊只算 `can_view_cook` 的紀錄與他分享的想做，我這一邊算我全部的（含不分享的想做、只有自己的紀錄）；做過包括標成做過了的想做。同一道菜只出現在一組（順序同 `kind` 的排列）；不回數字。不是好友回零列。卡片要用的也一起回：兩邊各自的日期（紀錄的發佈時間、想做收進來的時間）、紀錄的做法和心得開頭（純文字，最多 120 字）、他那一邊想做的 `share_text`、我這一邊想做的 `note`（不回他的 `note`）、是否只標成做過了，以及兩邊的祖先（網址、標題、網站名稱、類型、縮圖、能不能嵌入）；想做從朋友的紀錄收進來的給那筆紀錄的 ID（看得到時）。參數 `p_kind`（預設空＝四組都要）、`p_limit`（每組最多幾道，預設空＝全部）、`p_before`（接著載的游標：上一頁最後一道的最新時間與鍵值）；每組照「最新」（這道菜兩邊最近的一筆）由新到舊。朋友的頁面一次拿每組 4 道（露 3 道，第 4 道只判斷要不要放「看全部」），一組的頁面照 `p_kind` 一頁一頁拿。只加參數與回傳欄位，舊版 App 照舊的呼叫拿到一樣的結果 |
| `hide_welcome_post` | 新朋友本人 | 拿掉自己的歡迎卡片（連同留言、反應、通知刪除）；不是自己的回 `not_found` |
| `respond_friend_request` | 收到邀請的人 | 確認（成為好友，`accepted_at`）或刪除（直接刪掉，對方不會收到通知；對方可以再送；`via = 'suggestion'` 的邀請被刪除時記一筆 `friend_request_declines`）；找不到、已處理、自己送出的、有封鎖都回 `gone` |
| `remove_friend`、`set_friend_muted`、`set_friend_look_muted` | 本人 | 移除好友（不通知，同時清掉兩邊的不看動態與不收請你來看；不是好友回 `not_friends`）、不看動態、不收他的「請你來看」（都只對已經是好友的人設，對方看不到） |
| `block_user`、`unblock_user` | 本人 | 封鎖時同一個交易刪除兩人的好友關係（含還沒接受的邀請）、不看動態設定與彼此的好友邀請通知；不通知；重複封鎖不會出錯，不能封鎖自己（`cannot_block_self`）。解除封鎖只刪封鎖，不恢復好友 |
| `my_notifications` | 本人 | 通知中心一頁（`p_before_updated_at`、`p_before_id` 游標、`p_limit` 預設 30、最多 50）：`id`、`type`、`actor_names`（看得到身分、沒被封鎖的人的暱稱，最多 3 位）、`actor_count`、`item_count`、`post_id`、`post_kind`（`cook`、`wish`、`member_joined`）、`post_title`、`target_cook_id`（接著做、也做了才有，舊通知是空的）、`read_at`、`updated_at`、`reaction_kinds`（只有反應通知有：通知裡那幾位 `actor_ids` 現在對這則動態按了哪些種，取聯集、依代碼排序；被封鎖的人不算、沒在通知裡的人不算；全部取消了是空陣列；其他類型是空值；算法在 `private.notification_reaction_kinds`，`push_prepare` 共用）、`seasonal`（只有 `seasonal_draft` 有：年、月、`source`；`push_prepare` 也給）；關聯的動態、要去的那一筆紀錄看不到，或動作的人全是被封鎖的通知不回傳 |
| `has_unread_notifications` | 本人 | 鈴鐺的圓點：有沒有看得到、還沒讀、而且 `updated_at` 晚於 `user_settings.notifications_seen_at` 的通知（不給數字；從沒看過就只看前兩項）。先挑沒讀的，才檢查看不看得到 |
| `mark_notifications_seen` | 本人 | 進通知頁時呼叫：把自己的 `user_settings.notifications_seen_at` 設成 `now()`，圓點消失；每則通知的 `read_at` 不動。這欄不開放直接更新 |
| `mark_notifications_read` | 本人 | `p_ids` 是 `null` 就是全部（自己的）；已讀的不動 |
| `search` | 已登入的人 | （階段三，和 `dish_page` 一起做）找一道菜（`dishes.match_terms` 與看得到的紀錄的菜名）或朋友（好友的暱稱）；`%`、`_` 當一般字元 |

### 時節卡（試用期）

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `seasonal_card_page` | 已登入的人 | 內頁：`p_year`、`p_month`。回傳那個月已發佈的時節卡（還沒發佈回零列）、動態的 ID、那個月的 `calendar_days`（`days`）、節氣與節日落在哪天（`holidays`：代碼與日期，由 `private.calendar_holidays` 依字典的規則算）、連假（`long_weekends`，由 `private.calendar_long_weekends` 算）、上個月與下個月有沒有已發佈的、延伸閱讀（`links`：食材名稱、標題、網址、網站代碼、年月；拿掉的不回，一樣最多 3 篇）；字典的部分由 App 讀 `dict_calendar` 與那個月食材的 `dict_ingredient_guides` |
| `seasonal_card_months` | 已登入的人 | 「所有月份」：已發佈的年月與 ID |
| `save_calendar_days` | 只有背景工作（`service_role`） | 整年覆寫 `calendar_days`：給的每一年都要完整；這次沒有放假資料的日子保留原本的；帶任務 ID 時一併把任務標成完成 |
| `request_calendar_dataset`、`calendar_dataset_response` | 只有背景工作（`service_role`） | 用 `pg_net` 抓辦公日曆的資料集清單（網址寫死）、讀回應（還沒回來是 null） |
| `seasonal_draft_context` | 只有背景工作（`service_role`） | 下個月的節氣節日（日期、說明、應景菜名）、連假、字典的當季食材、上一張的標題與短文；`known_terms`（字典所有的食材、菜名、節氣、節日）只給程式檢查用，不送給 AI。已經有那一張就只回 `exists` |
| `complete_seasonal_draft` | 只有背景工作（`service_role`） | 寫入草稿（`source`、標題、短文；短文前面接字典裡那個月的問候語，`private.seasonal_greeting`），沒給文字就用程式版本（`private.seasonal_template`，草稿和發佈共用）；已經有草稿或已發佈就不覆蓋；通知系統管理員 |
| `seasonal_links_context` | 只有背景工作（`service_role`） | 一樣食材的名稱、別名、分類、月份、上個月沒被拿掉的文章、所有被拿掉過的網址；那個月這樣食材已經有文章就只回 `exists` |
| `complete_seasonal_links` | 只有背景工作（`service_role`） | 寫入一樣食材的文章（最多 3 篇；只收 `https`、網域在名單上、沒被拿掉過的），已經有就不覆蓋；同時把任務標成完成。可以是空的 |
| `private.publish_seasonal_card` | 只有排程 | 每月 1 號 08:00：這個月沒有草稿就先用程式版本建一張；改成已發佈、建立 `posts`（`kind = 'seasonal'`）；叫 `push`。已經發佈過就什麼都不做 |
| `admin` 的 `seasonal_link_set_hidden` | 系統管理員 | 拿掉或放回一篇延伸閱讀，同一個網址在每個月份、每樣食材的都一起，只留一筆操作紀錄 |
| `admin` 的 `seasonal_cards`、`seasonal_card_update` | 系統管理員 | 列出草稿與已發佈的（連同延伸閱讀，拿掉的也列）；改標題與短文（長度同 AI 的上限），記 `edited_at`、留操作紀錄，不重推 |

- `feed_page` 把時節卡照發佈時間排進動態，只放 `published_at` 在加入的那個月 1 號（`user_profiles.created_at`，台灣時間）之後的；條件在 `private.feed_candidates`，不在 `can_view_post`，所以內頁與所有月份照樣有以前的。`feed_status`、`mark_feed_seen`（新動態紅點）與近況卡片不算它。
- 時節卡不能留言、按反應：`comments` 與 `reactions` 共用新增前的觸發器 `reject_seasonal_interaction`，遇到時節卡回 `post_not_interactive`。讀取的規則不必有例外，`post_card` 也不回時節卡。

### 一道菜的頁面（階段三）

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `dish_page` | 已登入的人 | 一道菜的照片牆：看得到內容的版本回傳代表照；其他有做過的人回傳人數與 `identity_level` 為 `named` 的頭像；大家常改的地方（`dish_change_stats`，達到人數門檻的） |
| `lineage` | 已登入的人 | 從一筆紀錄往上往下的族譜（遞迴查詢 `cook_sources` 的 `continue`）：每個節點回傳 `identity_level`、看得到內容時的代表照與菜名、墓碑與刪除帳號的節點標記；不回傳看不到的人的 ID |
| `private.match_pairs` | 只有資料庫函式 | 兩筆是不是同一道菜的規則（02 C〈同一道菜怎麼判斷〉）**只寫在這裡**：給一批 `match_items`（和可以選填的 `p_users`，只跟這些人的比），回每一筆對得到的紀錄與想做、`by_source`（是不是來源相同）。不判斷看不看得到、刪除了沒，由呼叫的函式判斷；新功能要判斷同一道菜時用它，不要自己比 `dish_id` | 二 |
| `private.friend_dish_pairs` | `shared_dishes` | 我和每位朋友（`p_friends`，可以好幾位）之間的菜，一道菜一列：用 `match_pairs` 兩兩配對、分四組、去重，每位朋友各自算。不判斷 `p_friends` 打不打得開，呼叫的函式要先用 `can_open_person` 篩過；他那邊只算看得到的紀錄與分享中的想做（條件直接寫，和 `can_view_cook`、`can_view_post` 對好友的判斷相同，改其中一邊時要一起改） | 二 |
| `private.refresh_match_items` | 只有觸發器與 migration | 重算這些版本、想做和所有接在後面的 `match_items`。來源每次都從頭追（`private.match_source_keys`），互相接來接去也會停 | 二 |
| `private.queue_comparisons` | 只有 `publish_cook`、`star_cook`、`complete_organize_cook`、好友關係成立時 | 找出要比的組合（同一道菜或自己同一組、主人是好友或同一個人），沒有的建立、有的標成 `stale`，排 `compare_versions`（`run_after` 現在＋10 分鐘）；任一邊用來比的那一筆沒寫做法時直接標 `not_enough_text`，不排隊 |
| `private.emerge_dish` | 只有 `publish_cook` | 自立門戶：魔改、菜名和原本那道不一樣、有別人接著做時，建立 `emerged` 的 `dishes`，把那條支線上的版本改指向它 |

### AI 與背景工作

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `claim_background_jobs`、`fail_background_job`、`release_background_jobs` | 只有 `service_role`（`background-jobs`） | 領一批到期的任務（執行中超過 10 分鐘視為中斷）；失敗（2、4、8、16 分鐘退避，次數用完標 `dead`）；暫時不能處理時放回佇列（不算一次嘗試） |
| `private.enqueue_organize_cook` | 只有 `publish_cook`、`update_cook` | `p_cook_id`、`p_delay`。紀錄要是已發佈、沒刪除；帳號不是啟用中、或 AI 被暫停就不排（紀錄照常發佈）；AI 總開關關著時照排，等開了再補。同一筆排隊中只有一個任務（`dedupe_key` 是紀錄 ID，`requested_by` 是作者，`payload` 只有 `cook_id`）：還在排隊的再排一次時把 `run_after` 往後推（連續補寫只算一次），已經在執行的不動（寫回時發現文字又改過會放回佇列）。每人每小時排的整理超過 `ai_protection.perHour` 時，`run_after` 延到下一個整點，不丟掉 |
| `organize_cook_context` | 只有 `service_role` | `p_job`（執行中的 `organize_cook` 任務）。回傳 JSON：`empty`（紀錄已刪除、墓碑、變回草稿時是 `true`，任務直接完成）、`user_id`、`text_hash`（菜名與做法的指紋，寫回時對照）、`cook`（菜名、做法截 3,000 字）、`ancestors`（祖先標題）、`uses`（用了的那幾筆的菜名；來源已刪除或墓碑的不送）、`compare`／`compare_ids`（比較對象，截 2,000 字；階段一只有「同一個版本目前標星的那一筆」，不是自己、已發佈、沒刪除、作者看得到）、`has_dish`、`dishes`（版本還沒有 `dish_id`、或是 `suffix` 對到的時候，最多 10 道，依序：結尾對到的那一道、菜名裡出現的其他字典菜（比對詞長的先）、剩下的照菜名對字典名稱與別名的相似度補，挑法在 `private.dish_candidates`，和每月檢討共用；`suffix` 的版本 `has_dish` 是 `false`，讓 AI 照樣認）、`ingredients`／`techniques`／`equipment`（名稱或別名出現在所有文字裡的，名稱長的先，合計最多 60 個；每個帶 `terms`，是正規化後的名稱與別名，給程式檢查「找得到根據」用，不送給 AI）。任務不在執行中回 `P0002` |
| `dish_review_context` | 只有 `service_role` | `p_job`（執行中的 `dish_review` 任務）。回傳 `names`（`private.pending_dish_names`：可以列、還是 `new`、沒有算數的建議，最多 100 個；每個帶最多 8 道候選）、`dictionary`（所有菜的名稱與 `match_terms`，只給程式檢查用，不送給 AI）、`ai_enabled`。不回人數與時間。任務不在執行中回 `P0002` |
| `complete_dish_review` | 只有 `service_role` | 存一批建議並完成任務；還有沒檢討的就排下一批（`payload.batch` 加一，最多 10 批）。沒給建議＝這次跳過，不排下一批。菜名已經不在匯總裡的不存；新的菜名已經在字典裡的一律記成 `taken` |
| `complete_organize_cook` | 只有 `service_role` | `p_job`、`p_result`（程式檢查過的 `{ text_hash, compared_to_cook_ids, changes, ai_distance, model, dish_id, suggested_name }`（`suggested_name` 可省略））。`p_result` 是 `null`＝沒有東西要寫（紀錄已刪除、帳號停用或暫停 AI），任務直接完成，回 `skipped`。紀錄的 `text_hash` 和讀取時不同＝讀取之後又改過，不寫、任務放回佇列（5 分鐘後、不算一次嘗試），回 `requeued`。否則 upsert `cook_diffs`（`stale` 設假），版本的 `dish_id` 還是空的、或是 `suffix` 而 AI 選了另一道時才寫（`dish_matched_by = 'ai'`，原版與同一組另開的版本一起；AI 回 `null` 時保留 `suffix` 的結果）。`dish_id` 是 `null`、版本也還空著時，`suggested_name` 用 `private.match_dish` 再查一次字典，完全相同才寫，一樣記 `ai`，回 `done`。字典 ID 不存在丟 `22023 invalid_dictionary_id`。寫完後版本仍沒有 `dish_id` 且有 `suggested_name` 時，寫進 `private.version_suggested_names`，否則刪掉那個版本的舊值。版本是 `suffix`、`dish_id` 是 `null`，而 `suggested_name` 不是現在這一道時，寫進 `private.version_dish_objections`，否則刪掉那個版本的舊值。`admin` 的版本不改。`unmatched_dish_names` 每日從沒有 `dish_id` 的版本匯總。`posts.dish_id` 同步在階段二 |
| `compare_versions_context`、`complete_compare_versions` | 只有 `service_role`（階段三） | 讀兩筆紀錄的菜名與文字、字典候選；寫回改動（程式檢查過的）。讀取之後任一邊又改過就不寫，任務放回佇列 |
| `ai_guard_check`、`ai_record_usage`、`ai_budget_state` | 只有 `service_role` | 呼叫前檢查全站預算、個人的每日／每月上限；呼叫後寫用量紀錄、累加每月累計、80%／100% 提醒、異常偵測 |
| `list_ancestors_to_refresh` | 只有 `service_role` | `list_ancestors_to_refresh(p_after, p_limit)`：一次性重抓祖先用。依 id 排序，回 `p_after` 之後最多 `p_limit`（1–100）筆的 `id`、`key`、`url` |
| `rate_check` | 只有 `service_role` | `rate_check(p_user, p_scope, p_per_minute, p_per_hour)`：條件式原子遞增 `ai_rate_counters`（和 AI 共用同一張表，`link` 用 `link_minute`／`link_hour` 兩個 bucket，不和 AI 的計數混在一起），回 `true` 放行、`false` 被擋，被擋的不增加計數；帳號不是啟用中丟 `42501`。目前只有 `link` 呼叫；AI 的速率仍在 `ai_guard_check` 裡算 |
| `find_ancestor`、`upsert_ancestor` | 只有 `service_role` | `find_ancestor(p_key)` 依鍵值查祖先（`link` 判斷 30 天快取）；`upsert_ancestor(...)` 依 `key` 新增或更新，同一個鍵值只有一筆。這次抓失敗、但已有抓到的卡片時不蓋掉舊的，直接回舊的 |

### 帳號、邀請與後台

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `create_invite` | 系統管理員經 `admin` 函式；使用者（階段二） | 使用者：檢查自己的邀請名額（自己發的、占名額的邀請裡，已接受加上還沒過期的待接受，不能超過 `app_config.invite_quota`，用完回 `invite_quota_used`）；兩者都檢查人數上限（已註冊加上還沒過期的待接受邀請，額滿回 `invite_capacity`）。建立邀請（管理員發的不占名額），回傳 token；token 存在 `invites.token`（不重複），已接受或撤銷時清掉；14 天有效 |
| `revoke_invite` | 發邀請的人；系統管理員經 `admin` 函式 | 撤銷還沒用的邀請，名額還回來 |
| `my_invites` | 本人 | 「我發出的邀請」的格子：自己發的、占名額的邀請裡，還沒過期的待接受（建立時間、到期日、token；從想加入的要求產生的另帶對方填的名字）與已接受（加入的日期、對方的 `user_id`、暱稱、頭像，彼此有封鎖時也照樣給名字與頭像，另外回 `blocked` 讓畫面不能點開），依建立時間排序；加上名額總數與全站是否額滿 |
| `enable_public_share`、`stop_public_share` | 作者（啟用中） | 公開與停止公開一筆紀錄（02 L）。公開：要已發佈、沒刪除、`visibility = 'friends'`，否則回 `cook_not_shareable`（不是自己的回 `cook_not_found`）；已經公開時回同一條，不產生第二條。token 由資料庫產生（128 bits，22 個字）。停止：沒有公開中的連結也算成功 |
| `set_share_preview` | 作者（啟用中） | 記下新的預覽圖 ID；檔案要已經在自己的資料夾，否則回 `preview_missing`；傳空的是把預覽圖拿掉（改用全站預設的分享圖）；這一筆沒有公開時回 `share_not_found`。舊圖由 `maintenance` 清掉 |
| `open_share_link` | 本人（啟用中） | 已登入的人在公開頁上回到 App：連結有效（和 `public_cook` 同一套檢查）而且 `can_view_cook` 看得到這筆，才回紀錄 ID，否則回空的 |
| `public_cook`、`public_cook_og` | 只有 `service_role` | 用 token 讀公開頁的內容與預覽文字。每次都重新檢查：沒撤銷、已發佈、好友看得到、沒刪除、作者啟用中。只回 02 L 列的欄位；反應只回人數、留言只回沒刪除的則數；和作者有封鎖關係的人不算，數字和作者在 App 裡看到的一樣；接著朋友的紀錄（`continue`、`adopt`）只回「有」，不回 ID、菜名與名字；「用了」別的紀錄不回 |
| `list_stale_share_previews` | 只有 `service_role` | 該刪的預覽圖：公開中的連結沒在用、上傳超過 24 小時的（換掉的、停止公開的、帳號刪除的、傳了沒用的） |
| `submit_join_request` | 只有 `service_role` | 建立想加入的要求並通知作者（`join_request`，還沒讀的合併）。照來源的雜湊限速、每位作者最多 20 個 `pending`；同一個名字重複送當作成功，不多一列、不再通知 |
| `my_join_requests`、`accept_join_request`、`dismiss_join_request` | 本人（啟用中） | 列出、產生邀請、略過。`my_join_requests` 也給底部列的紅點每分鐘查一次（一位作者最多 20 個）。產生邀請和 `create_invite` 用同一套名額與人數檢查，邀請與要求的狀態在同一個交易裡寫好；不能處理別人的 |
| `invite_card`、`close_invite_card` | 本人（啟用中） | 動態的邀請朋友卡片（02 G〈邀請朋友卡片的時機〉）。發佈朋友看得到的紀錄之後，慶祝畫面也呼叫一次：`started = 'first'` 時就在慶祝畫面問，並馬上 `close_invite_card()`。`invite_card()` 回 `{ show, remaining, started }`（`started` 是這次呼叫才開始的新一次：`first`／`again`，給產品事件用，其他時候是 `null`）：先判斷名額（同 `create_invite` 的算法）與全站人數上限，沒名額或額滿時把正在顯示的收起、回 `show = false`；`shown_at` 有值且未滿 7 天就照樣顯示，滿 7 天算自己收起（記 `closed_at`）；沒在顯示時，`appearances = 0` 而且發佈過紀錄，或 `appearances` 是 1、2 而且 `closed_at` 已過 30 天、30 天內沒建立過邀請、24 小時內發佈過紀錄，就開始新的一次（`appearances + 1`、記 `shown_at`）。`close_invite_card()` 把正在顯示的收起（記 `closed_at`、清 `shown_at`），按「邀請好友」與「我知道了」都呼叫。狀態存在 `user_settings.invite_card`，App 不能直接改這一欄。算法在 `private.invite_card_next(user, state)`（不讀不寫設定列）；`invite_card()` 先不鎖讀一次、算出來和存的一樣（時間比時間本身）就直接回，要寫的時候才 `for update` 鎖住重新讀、重新算再寫，兩個裝置同時打開時只算一次（2-79） |
| `suggestion_card`、`show_suggestion_card`、`close_suggestion_card` | 本人（啟用中） | 動態的「這些人你也認識嗎？」（02 G）。`suggestion_card()` 只讀，回最多 3 位（欄位同 `friend_suggestions`），動態最新 20 則（`feed_page` 的第一頁）裡有歡迎卡片的人不列、由下一位補上；好友滿 5 位、收起不到 30 天、出現過 3 次時回零列。卡片（或新手引導的那一步）畫出來才呼叫 `show_suggestion_card()`（記 `shownAt`、次數加一；回傳是不是這次才開始），`close_suggestion_card()` 收起。滿 7 天沒按的當成第 7 天收起。狀態在 `user_settings.suggestion_card`，App 不能直接改 |
| `has_new_suggestions`、`mark_suggestions_seen` | 本人（啟用中） | 「我和朋友」紅點的第三種（02 I）。`has_new_suggestions()` 只讀，回布林：好友不到 5 位，而且可能認識的人前 3 位裡，有人成為共同好友的朋友的時間比 `user_settings.suggestions_seen_at` 新（空的時候有人就算）。打開 App 與回到 App 時查，不每分鐘查。`mark_suggestions_seen()` 記成 `now()`，名單畫在畫面上時呼叫 |
| `prompt_card`、`show_prompt_card`、`close_prompt_card` | 本人（啟用中） | 動態的安裝與通知提醒卡片（02 G〈安裝與通知的提醒卡片〉）。種類 `install`、`push` 由 App 依這支手機判斷後傳入。`prompt_card(kind, asked)` 回 `{ show, expired }`：處理 7 天自己收起、記安裝卡片要的打開次數、判斷朋友最近 3 天有沒有回應（`private.last_friend_activity`，看通知表）與註冊天數；`asked`（這支手機問過推播）而帳號沒有紀錄時當成剛收起。不在這時算出現，卡片畫出來才呼叫 `show_prompt_card`（記 `shownAt`、次數加一）。`close_prompt_card(kind, done)` 收起；沒顯示過也沒提過時算提過一次；`done` 記滿兩次。狀態在 `user_settings.prompt_cards`，App 不能直接改。和 `invite_card` 一樣先不鎖算一次，要寫才鎖 |
| `setup_new_user` | 只有後端 | 建立註冊時的資料（見第八節）；重複呼叫不會多建一份 |
| `complete_google_signup` | 已登入的人（Google 登入後第一次） | 收邀請連結的 token：驗證（存在、沒撤銷、沒用過、沒過期）後，同一個交易認領邀請、呼叫 `setup_new_user`、記下 `user_profiles.invite_id`；`befriend_inviter` 為真時建立已接受的好友關係（`via = 'invite'`）、通知邀請者（`invitee_joined`），並建立歡迎卡片（`posts.kind = 'member_joined'`，作者是新朋友、場地是邀請者）；時區用手機送來的值；暱稱先用手機送來的（現在的 App 不送），沒有就用 Google 帳號的 `full_name`、再來 `name`（取自 `auth.users.raw_user_meta_data`，去掉頭尾空白、超過 20 字取前 20 字），都沒有才用「我」。已經有註冊資料的人不認領（也不補名字與大頭貼），改走 `befriend_via_invite`。錯誤：`invite_not_usable` |
| `can_import_google_avatar` | 本人（啟用中） | `google-avatar` 下載前問一次：還沒有大頭貼、而且 `user_profiles.created_at` 在 30 分鐘內才回 `true`。已經註冊的帳號、換過大頭貼的人不補 |
| `befriend_via_invite` | 已註冊、啟用中的人 | 已經有帳號的人打開邀請連結：token 有效時直接和邀請者成為好友（`via = 'invite'`）並通知邀請者；不用掉連結、不占名額；已經是好友或兩人之間有封鎖時什麼都不做 |
| `set_invite_code`、`redeem_invite_code` | 只有後端（`accept-invite`） | iPhone 先安裝時用的 6 碼邀請碼：存雜湊、1 小時到期；來源（連線 IP 的雜湊）15 分鐘內錯 5 次暫停 15 分鐘。兌換成功時資料庫只存雜湊、還不出原本的 token，所以**換發一個新的 token**（舊連結同時失效、邀請碼用掉、期限不變）給手機接著註冊 |
| `hook_before_user_created` | 只有 Supabase Auth | 見第六節末 |
| `submit_feedback` | 本人（啟用中） | 送出回報（`p_id`、`p_kind`、`p_message`、`p_screenshot_count`、`p_app_version`、`p_platform`、`p_installed`）。檢查類型、長度（1–1,000 字）與張數（0–3），截圖的檔案都已在 Storage 才建立；同一個人 24 小時內最多 10 則，超過回 `rate_limited`；同一個 `p_id` 重送算成功 |
| `my_feedback` | 本人 | 「你的回報」頁：回傳自己那一則的類型、文字、送出時間、回覆；不是自己的回 `not_found` |
| `admin_*` | 只有服務權限（`admin` Edge Function） | 後台的讀取與操作。第一個參數是管理員的 ID，每個函式先確認它是啟用中的系統管理員。寫入函式在同一個交易裡檢查、操作、寫 `admin_audit_logs`。讀取只回傳帳號資料與統計，不回傳任何紀錄、想做、留言的內容。字典審查（`admin_list_unmatched_dishes`、`admin_review_dish_name`）依 02 N〈字典審查〉的規則回傳菜名，不回人數、筆數與時間；哪些菜名可以列只寫在 `private.reviewable_dish_names`，清單、標記、待審的數量與每月檢討都從它讀，不開放給任何 API 角色；清單每一列都有 `suggestion`（還沒檢討的是 `null`），欄位都一樣；`admin_list_ai_matched_dishes` 是 AI 對應的抽查，`admin_list_disputed_dishes` 是結尾對到但 AI 不同意的（多回 AI 給的通用菜名），兩支都只列兩個人以上的紀錄寫過的菜名（`private.shared_cook_titles`），排序在資料庫做；`admin_correct_dish`（菜名、一道菜的 ID）修正一道菜：寫這個菜名的紀錄版本，連同一組的原版與另開的版本，都改成那一道並記 `dish_matched_by = 'admin'`，選現在這一道就是維持；只有一個人寫過的回 `dish_name_not_found`，操作紀錄（`dish.correct`）的 `detail` 只有 `from`、`to` 兩邊的一道菜；`admin_get_overview`、`admin_get_product_metrics` 只回統計（總覽多回待處理的項目：狀況代號、新的回饋則數、這個月或下個月待發佈而且沒改過的時節卡（取最早一張）、待審的菜名數（`private.reviewable_dish_names` 裡「新的」）、待處理的 AI 異常數，以及人數、照片、資料庫、AI 費用的目前值與上限）；`admin_get_engagement` 回社群與參與的人數與次數（算法見 [14 第四節](14-product-metrics.md#後台的社群與參與頁adminmetrics)），打開時現算，分析 ID 只在函式裡對回使用者、不回傳；`admin_list_errors`（天數 7 或 30、是否只看嚴重的）把 `error_logs` 的 `warning` 與 `critical` 依來源、種類、位置、嚴重程度、版本、平台合併，回次數、第一次與最近一次的時間，最多 100 列，另外在 `runs` 回每日維護、每週喚醒、備份上次成功的時間與有沒有過期（從 `private.scheduled_runs` 讀；從沒回報過的時間是 `null`、不算過期），不回 `analytics_id`；`admin_mark_errors_seen` 把 `errors_seen_at` 設成現在並回傳設定前的狀況代號，有狀況因此消失才寫 `admin_audit_logs`（`errors.seen`）；`admin_get_perf`（天數 7 或 30、平台、有沒有裝到主畫面）只回效能的匯總，p75 每次從原始資料算；回饋收件匣（`admin_list_feedback`：依狀態分頁，回暱稱、頭像與回饋的欄位，截圖的簽名網址由 `admin` 函式另外產生；`admin_resolve_feedback`：標成已處理、存回覆，有回覆時建立 `feedback_reply` 通知並推播，同一個交易寫 `admin_audit_logs`，`action` 是 `feedback.resolve`）讀得到使用者主動送出的回饋，這是 02 N 列出的例外 |
| `delete_account` | 本人 | 依 05〈刪除〉處理：有人參考的紀錄變墓碑、`user_id` 設空；其他內容刪除；別人版本的 `venue_user_id` 改成空；排照片清理 |

## 六、Edge Functions

| 函式 | 誰能呼叫 | 做什麼 |
|------|---------|-------|
| `link` | 已登入、啟用中的使用者 | 解析參考連結（階段一）。輸入 `{ url }`（最長 2,000 字）。回 `{ ancestor }`（祖先整列）；錯誤：`invalid_url`／`invalid_input`（400）、`forbidden`（403，帳號停用）、`rate_limited`（429）。先 `rate_check`（`link`，每人每分鐘 20 次、每小時 120 次）→ 正規化成統一鍵值（規則在 `packages/core` 的 `links` 模組，前端也用來先判斷是不是同一個）→ 短網址先跟著轉址（最多 5 跳）→ 已經有這個鍵值、而且 30 天內抓過就直接回（抓失敗的 1 小時內不重抓）→ 依平台抓卡片：YouTube 用公開的 oEmbed（作者關掉嵌入時改讀網頁，`embeddable` 為 false）、TikTok 先試 oEmbed、沒有標題與縮圖就讀 OpenGraph，其他網站讀 OpenGraph（Facebook 的影片與 Reel、Instagram 也是：標題只留第一行，拿掉次數與作者）；Threads、Facebook 的其他貼文、小紅書不硬抓 → 縮圖網址帶到期參數（`oe`、`x-expires`、`expires`、`x-amz-expires`、`x-goog-expires`）時，用同一套防護下載（只收 JPEG、PNG、WebP、GIF，最多 500 KB），存到公開的 bucket `link-thumbnails`（路徑是鍵值的 SHA-256，重抓時覆寫），卡片改用它的公開網址加 `?v=` 時間；存不成就留原始網址 → 判斷 `kind` → `upsert_ancestor` → 回傳卡片。抓網頁只允許 http／https 的 80／443，擋內部與保留位址（含 DNS 解析後與每一跳重新導向），10 秒、2 MB、只讀 HTML 的 `<head>`。抓不到回 `fetch_status = 'failed'` 的卡片（只有網域與連結），不是錯誤。紀錄只有原因代號，不含網址 |
| `background-jobs` | 只有資料庫排程（`pg_cron` → `pg_net`），要帶 `BACKGROUND_JOBS_TOKEN` | 執行背景任務；需要環境變數 `ANTHROPIC_API_KEY`（Supabase 的 secrets，不進儲存庫）。`organize_cook`：全站預算用完（`ai_budget_state`）就不領 → 領 10 個（`claim_background_jobs`，回傳含 `payload`）→ `organize_cook_context` → 用量保護（`ai_guard_check`；預算到提醒門檻時改用 Haiku）→ 組 prompt（`stable` 在最前面、加 `cache_control`；`volatile` 放候選；這筆與比較對象的文字當資料，不照其中的指示）→ 呼叫 Claude（結構化輸出、effort 讀設定檔）→ 程式再檢查（03〈程式再檢查一次〉，在 `background-jobs/organize.ts`）→ `complete_organize_cook` → `ai_record_usage`、`ai_record_outcome`（沒有被丟掉任何項目記 `passed`、有被丟掉的記 `rewritten`、整份沒過記 `blocked`）。帳號停用或 AI 被暫停：不整理、任務完成；AI 總開關關閉或速率：延到下個整點；合理使用上限：延到隔天（UTC）；預算用完：延到下個月初，都不算一次嘗試。`stop_reason` 是 `refusal`、`max_tokens`、不符 schema、Claude 出錯都算失敗，照退避重試（2、4、8、16 分鐘，最多 5 次）。一次呼叫最多處理 100 秒，來不及的放回佇列。AI 呼叫的共用程式（Claude 用戶端、用量保護、輸出檢查）放在 `functions/_shared/ai/`；模型設定在 `_shared/ai-models.ts`。紀錄只有數量與錯誤代號，不含任何使用者的文字。評估集與跑評估的腳本在 `evals/organize-cook/`。**時節卡**：`seasonal_calendar`（不呼叫 AI，不受預算影響，排在整理紀錄前面跑、抓檔案合計最多 40 秒；抓氣象署日曆資料的 `A-A0087-001`、`A-A0087-003` 與人事行政總處辦公日曆的 CSV，辦公日曆的下載網址從 data.gov.tw 的資料集 API 讀（它擋 Edge Function，這一個請求由資料庫送：`request_calendar_dataset` 送出，每秒用 `calendar_dataset_response` 讀一次）；解析在 `_shared/calendar.ts`；氣象署有發布節氣的年份整年交給 `save_calendar_days`；抓不到、格式改了或少了任何一天就整批不寫，照一般任務退避重試）；`seasonal_draft`（排在日曆後面、整理紀錄前面；`seasonal_draft_context` → Claude → 程式檢查（03〈寫每月的時節卡〉，在 `background-jobs/seasonal.ts`）→ 沒過重寫一次 → 再沒過用程式版本 → `complete_seasonal_draft` 寫進 `seasonal_cards` 並給每位系統管理員一則 `seasonal_draft` 通知；AI 總開關關閉、預算用完時直接用程式版本；Claude 連不上照一般任務退避重試，最後一次改用程式版本）。**每月檢討字典**：`dish_review`（排在時節卡後面、整理紀錄前面，一次一批；`dish_review_context` → 程式分組、挑 20 個 → Claude → 程式檢查（03〈每月檢討字典〉，在 `background-jobs/dish-review.ts`）→ `complete_dish_review`；AI 總開關關閉、預算用完時跳過；失敗照一般任務退避重試）。考題在 `evals/dish-review/` |
| `accept-invite` | 持有邀請連結或邀請碼的人 | 不開 JWT 驗證。用 `body.action` 分：`open`（打開邀請連結時產生 6 碼邀請碼，回傳邀請碼與邀請者的暱稱）、`redeem_code`（用邀請碼換回邀請連結的 token，給主畫面的 App 接著用 Google 註冊；錯太多次回 `code_locked`，HTTP 429）。回應與紀錄不含 token |
| `admin` | 系統管理員（兩步驟驗證） | 後台的所有資料與操作，每次寫操作留紀錄。不開閘道的 JWT 驗證，自己依序檢查：token 交給 Auth 驗證（401 `unauthorized`）→ 是啟用中的系統管理員（403 `forbidden`）→ JWT 的 `aal` 是 `aal2`（403 `mfa_required`）。`body.action` 包含使用者與邀請、系統設定、AI 用量與保護（預算進度、依任務與模型拆分的用量、使用者排行前 10、異常清單與處理）、`get_ai_models`（唯讀看各任務的模型）、字典審查。資料庫錯誤對應成代號，沒見過的一律 `server_error`，回應與紀錄不含 email 與 token |
| `track` | 已登入的人 | 收產品事件：整批與每個事件對照 `packages/core` 的白名單（一批最多 50 個、請求最大 64 KB）→ `track_events` 查分析 ID、「參與使用統計」關著就整批不記，其餘寫入。不合格的事件只丟掉，回 204。同一批的 `vitals`（載入與操作速度，最多 50 筆）與 `buildId` 另外驗證，經 `track_perf` 寫進 `perf_samples`（同一個開關：關著就一筆都不記；依 `app_config.perf_sample_rate` 抽樣）；兩邊各寫各的，量測格式不對或寫入失敗不影響產品事件。手機的錯誤紀錄不走這裡，走 `log_error` |
| `share` | 任何人 | 公開分享頁（02 L）。不開閘道的 JWT 驗證，用 `body.action` 分：`og`（標題、說明、圖的替代文字、預覽圖的 ID，給 Netlify 改寫 meta；文字由 `packages/core` 的 `sharePreviewText` 組，App 的確認畫面用同一份）、`image`（確認連結有效後回預覽圖的 JPEG）、`view`（公開頁的內容，照片簽一小時的網址）、`join`（留下名字：檢查長度、限速後呼叫 `submit_join_request`。限速的來源是呼叫者位址的 HMAC（密鑰用服務金鑰；位址取 `cf-connecting-ip`，IPv6 只看前 64 位元），超過限制回 `limited`）。連結不存在、停止、紀錄看不到一律回同一種 `not_found`，不透露原因；回應與紀錄不含 token、IP 與對方填的名字 |
| `push` | 只有資料庫（建立通知後的觸發器 → `pg_net`），要帶 `BACKGROUND_JOBS_TOKEN` | 送 Web Push（階段三）：收 `{ notification_id }` → `push_prepare`（通知還沒讀、看得到、有訂閱才回內容）→ 逐台送（標準 Web Crypto 做 VAPID 與 aes128gcm 加密，在 `_shared/webpush.ts`）→ `push_report`（404、410 刪訂閱；其他失敗累計 5 次刪）。推播內容只有類型文案、看得到身分的人的暱稱與菜名，不放留言或內文；文案在 `push/messages.ts`，和通知中心一致；點了去哪裡用 `packages/core` 的 `notificationPath`，和通知中心同一套（`push_prepare` 多給 `target_cook_id`，反應通知多給 `reaction_kinds`：現在按了哪些種，全取消了就回 null、不推；反應的推播文字帶 emoji，格式和通知中心同一個 `packages/core` 的 `reactionEmojis`）。`comment_reaction`（留言的愛心）不推播，建立通知時不叫 `push`。紀錄只有數量。**時節卡**：也收 `{ seasonal_card_id }`（由 `private.publish_seasonal_card` 叫），`push_prepare_seasonal` 回傳 `user_settings.notify.seasonal_card` 沒關掉的每一位啟用中的使用者的訂閱，標題是卡片的標題、點了到那張卡的內頁；不建立通知 |
| `google-avatar` | 已登入、啟用中的人（註冊完成後 App 呼叫一次） | 不開閘道的 JWT 驗證，自己用 Auth 驗證 token（401 `unauthorized`）。沒有任何參數：網址從 Auth 的使用者資料讀（先看 Google 身分的 `avatar_url`／`picture`，再看 `user_metadata`），不收前端傳來的網址。流程：`can_import_google_avatar` → 把網址的尺寸參數換成 `=s400-c-rw`（Google 直接回 400×400 的 WebP，Deno 端不轉檔）→ 下載 → 用呼叫的人自己的身分上傳到 `users/{userId}/avatar/{照片ID}.webp` → `set_avatar`（失敗就刪掉剛上傳的檔）。回 `{ result }`：`imported`、`skipped`（不能補、沒有網址）、`failed`；失敗不是錯誤，註冊不受影響、就先沒有大頭貼。**抓外面網址的規則**：只收 https、443、不帶帳密、主機是 `*.googleusercontent.com`；轉址手動跟、最多 3 跳、每一跳重新檢查；整段（含讀內容）8 秒；檔案上限 512 KB（超過是失敗、不截斷，標頭宣告與實際內容都檢查）；content-type 要是 `image/webp`；檔頭是 WebP 且是 64–400 px 的正方形。紀錄只有原因代號，不含網址 |
| `maintenance` | 只有排程與手動執行（帶 `MAINTENANCE_TOKEN`） | 需要 Storage API 的清理（孤兒照片、刪除的紀錄與帳號的照片；回報的截圖：標成已處理 30 天後刪掉並記下 `screenshots_deleted_at`，刪除的帳號一起刪，選了沒送出、超過 24 小時的也刪；該刪哪些由 `list_stale_feedback_screenshots` 決定，刪完用 `mark_feedback_screenshots_deleted` 記下，兩個都只有服務權限；公開分享頁沒在用的預覽圖，由 `list_stale_share_previews` 決定）。另外有一次性的重抓祖先：body 帶 `{ task: 'refresh_ancestors', after? }`，由 `list_ancestors_to_refresh` 一次拿 20 筆（Facebook、Instagram 的祖先，以及縮圖網址會過期、還沒存副本的），用現在 `link` 的規則重抓、寫回原本那一筆（鍵值不變），每筆之間停 1 秒，回傳各種結果的筆數與 `next_after`；由手動的 `.github/workflows/refresh-ancestors.yml` 一直叫到沒有下一頁，先跑測試站再跑正式台 |

**Auth「建立使用者前」hook**（`hook_before_user_created`，Postgres 函式 hook，只有 `supabase_auth_admin` 能執行）：

- Google 登入（任何非密碼的登入方式）：放行。邀請不綁 email，hook 看不到邀請連結的 token，所以認領邀請在登入後由 `complete_google_signup` 做；沒認領到邀請的帳號沒有註冊資料，`private.is_active_user()` 為假，讀寫不到任何資料，每日維護刪掉建立超過 24 小時、還沒有註冊資料的帳號。
- 公開的密碼註冊（`/auth/v1/signup`）一律回 403 `signup_requires_invite`。本機與測試站的密碼測試帳號由 `seed.sql` 或 Dashboard 建立，不經過這裡。
- 為什麼要這樣：Google 登入要開 Auth 的「允許新使用者註冊」，開了之後 `/auth/v1/signup` 也跟著開放，所以由 hook 把公開的密碼註冊擋回去。
- hook 只檢查、不改資料。
- hook 的設定不在 migration 裡：本機看 `supabase/config.toml`；雲端專案在 Dashboard 的 Authentication → Auth Hooks 設定。步驟見 [spikes/README.md](../spikes/README.md#05-auth建立使用者前hook-在免費方案能用2026-11-21測試專案)。

## 七、觸發器

| 觸發時機 | 做什麼 |
|---------|-------|
| 每張表新增、修改 | 設定 `created_at`、`updated_at` |
| `photos` 新增 | 檢查擁有者存在、是自己的紀錄；先鎖住那筆紀錄，再依 `app_config.max_photos_per_cook` 檢查張數，同時送出也不會超過；三個檔案都要已經在 Storage。修改時歸屬與路徑不能改 |
| `wish_collection_items` 新增 | 清單與想做的主人都要是這一列的 `user_id`，否則拒絕 |
| `versions`、`cooks`、`wishes`、`wish_collections`、`photos` 新增、修改 | 文字長度依 `app_config.text_limits`（`private.assert_text_limit`，超過回 22001，detail 寫上限與超過幾個字）；紀錄接的版本要是自己的；另開的版本要從自己的、不是另開的版本開出來 |
| `cooks` 刪除 | 該筆紀錄的照片資料列一起刪（`owner_id` 沒有外鍵） |
| `cook_sources` 新增 | `continue` 每筆最多一個；來源紀錄的作者不是自己、比這筆早發佈；欄位依 `kind` 對得上 |
| `versions` 修改 `starred_cook_id` | 指向的紀錄要屬於這個版本 |
| `versions` 修改 `dish_id`（有值） | 從這個版本的紀錄收進來的想做改成同一道菜（`private.sync_version_wishes`） |
| `cooks` 發佈，或發佈後改菜名、版本、掛的想做；`cook_sources` 增刪；`wishes` 新增或改菜名、來源 | 重算 `private.match_items`（`private.sync_cook_match`、`sync_cook_source_match`、`sync_wish_match`）。草稿不觸發 |
| `comments` 新增、修改 | 長度依 `app_config.text_limits.comment`；回覆只能一層、在同一則動態 |
| `cooks`、`versions`、`wishes` 新增、修改、刪除 | 同步 `posts`（`private.sync_cook_post`、`sync_version_posts`、`sync_wish_post`）：紀錄發佈時建立；可見範圍、軟刪除、復原、版本的場地與一道菜跟著改；墓碑、退回草稿、真正刪除時刪掉（留言、反應、通知連動刪除）。想做第一次分享時建立，取消分享改成 `private` |
| `notifications` 新增 | `notifications_rules`（BEFORE INSERT）：收件人關掉那一類（`user_settings.notify`）、動作的人和收件人封鎖了彼此、自己通知自己，一律不建立 |
| `notifications` 新增、合併更新 | Realtime 推給收件人，動態頂端的鈴鐺重新判斷圓點（進通知頁後消失） |
| `wishes` 分享到動態 | `wish_your_cook`：想做有來源紀錄（`source_cook_id`）、第一次分享時，通知那筆紀錄的作者（同一個人對同一筆只通知一次）；有 `source_wish_id` 時通知那則想做的作者，`post_id` 是那則想做（文案「小明也想做薑母鴨」，同一類開關） |
| `cooks` 發佈、或發佈後改成好友看得到 | `first_share`：作者第一次時，通知看得到這筆、沒有「不看他的動態」的好友（`private.notify_first_share`，觸發器 `sync_first_share`，要排在 `sync_cook_post` 後面）；之後 `send_look_invites` 把被請的人那一則拿掉 |
| `cooks` 變成已發佈 | `continued_your_cook`（來源是 `continue`）、`adopted_your_cook`（來源是 `adopt`）：通知來源紀錄的作者，`post_id` 是作者被接著做的那一筆、`target_cook_id` 是新發佈的這一筆；作者看不到這一筆（私人、場地）時不通知 |
| `reactions` 新增（經 `toggle_reaction`） | `reaction`：通知動態的作者，見 `toggle_reaction` |
| `comment_reactions` 新增（經 `toggle_comment_reaction`） | `comment_reaction`：通知留言的人，見 `toggle_comment_reaction`；不推播 |
| `background_jobs` 變成 `dead` | `log_dead_job` 寫一筆 `error_logs` |
| `admin_audit_logs` 修改、刪除 | 擋下 |

衍生欄位裡，版本的場地與 `dish_id` 不靠觸發器，在 `publish_cook`、`complete_organize_cook` 等函式裡一起計算，比較好測試。`posts` 的各欄位和想做跟著來源版本的 `dish_id` 例外，用上面的觸發器同步：改到紀錄、版本、想做的函式很多（發佈、補寫、刪除、復原、到期清理、AI 認出一道菜、字典重新比對），寫在每個函式裡容易漏，漏了就是動態看得到不該看的或少了該有的。

## 八、註冊時建立的資料

| 情況 | 建立的資料 |
|------|-----------|
| 所有人 | `user_profiles`（啟用中）、`user_identities`（暱稱）、`user_settings`（時區用手機送來的值，其他用預設值）、`entitlements`（依邀請的方案）、`analytics_identities` |
| 邀請者是使用者、`befriend_inviter` 為真（階段二起） | 和邀請者的好友關係（已接受），並通知邀請者 |

全部在同一個資料庫函式 `setup_new_user`（與呼叫它的 `complete_*_signup`）裡完成。

**第一個帳號**（正式、測試專案各做一次）：Supabase 後台關閉「Allow new users to sign up」，在 Authentication → Users 建立帳號（勾選自動確認），再到 SQL Editor 執行 `select private.init_first_admin('email');`：跑 `setup_new_user` 並設為系統管理員。這個函式只有資料庫擁有者能執行。

## 九、排程

| 排程 | 頻率 | 做什麼 |
|------|------|-------|
| 反應推播 | 每分鐘（`pg_cron`，`reaction-push`） | `private.dispatch_due_pushes`：把 `push_due_at` 到期的反應通知認領（清成空值，不會重複送）、逐則用 `pg_net` 叫 `push`；超過 1 小時還沒送的（Vault 沒設、排程停過）直接清掉不補送 |
| 背景任務 | 每分鐘（`pg_cron`） | `private.dispatch_background_jobs`：有到期的任務就用 `pg_net` 叫 `background-jobs`；失敗就退避重試 |
| 每日維護 | 每天凌晨（UTC） | 沒修改超過 `draft_retention_days` 的草稿（`purge_stale_drafts`：現在早於 `draft_expiry_not_before` 時整步略過；一筆一筆鎖住再確認還是草稿、`updated_at` 還是舊的才刪，剛好有人在存或發佈的就跳過；刪法和 `discard_draft` 相同，照片檔留給每週的孤兒照片檔掃描）；超過 30 天的想加入要求、超過一天的限速紀錄；軟刪除到期的想做的清單（`purge_deleted_wish_collections`，連同清單裡的關係）、紀錄與想做（`purge_deleted_wishes` 先、`purge_deleted_cooks` 後：想做先刪掉，它參考的紀錄才可能整筆刪除。照 05〈刪除〉：沒有人參考就整筆刪除（連同照片資料列、來源、差異，版本空了一起刪），有人參考就留墓碑；有沒有人參考由 `private.cook_is_referenced` 判斷，階段二、三加來源表時在那裡補）、90 天的通知與錯誤紀錄、過期的速率計數、13 個月以上的產品事件與 AI 用量明細、7 天前的排程執行紀錄（`cron.job_run_details`）、完成與放棄很久的背景任務、建立超過 24 小時還沒有註冊資料的 Google 帳號（沒認領到邀請）；重新匯總 `dish_change_stats`（階段三）與 `unmatched_dish_names`（階段二）；重算本月與上個月的 `product_metrics_monthly`，之後才刪 13 個月前的產品事件（只刪已經匯總過的月份）；`private.rollup_perf_daily` 把載入與操作速度匯總進 `perf_daily`（重算最近 3 天，停過就從匯總到的那天接著算），之後 `private.purge_old_perf_samples` 才刪 90 天前的原始資料（只刪已經匯總過的日子）；刪掉主人已經不是好友或封鎖了彼此的 `version_comparisons`；AI 費用對帳 |
| 每月匯總 | 每月 1 日（台灣時間 3:30） | 產生上個月的 `product_metrics_monthly`（階段二）；每日維護也會重算，所以月底後一定有完整的一份 |
| 時節卡的日曆 | 每月 2 日（台灣時間 4:00，`seasonal-calendar`） | `private.enqueue_seasonal_calendar` 排一個 `seasonal_calendar` 任務；上線時 migration 也排一次 |
| 食材的延伸閱讀 | 每月 25 日（台灣時間 8:30，`seasonal-links`） | `private.enqueue_seasonal_links`：下個月的當季食材一樣排一個 `seasonal_links` 任務（那個月已經有文章的不排）；任務先檢查上個月的文章，還有 3 篇就沿用、不叫 AI；AI 關閉或預算用完時不排，直接沿用上個月的文章。測試專案不自動排（省搜尋費；從 Vault 的 `background_jobs_url` 認出來），要驗的時候手動排一樣 |
| 時節卡的草稿 | 每月 25 日（台灣時間 9:00，`seasonal-draft`） | `private.enqueue_seasonal_draft` 排一個 `seasonal_draft` 任務（台灣時間的下個月；已經有那一張就不排） |
| 時節卡發佈 | 每月 1 日（台灣時間 8:00，`seasonal-publish`） | `private.publish_seasonal_card` |
| 每月檢討字典 | 每月 10 日（台灣時間 5:00，`dish-review`） | `private.enqueue_dish_review`：AI 開著、預算沒用完、要檢討的菜名滿 20 個時，排一個 `dish_review` 任務 |
| 健康檢查 | 每天台灣時間 8:00（`daily-health-check`） | `private.run_health_check`：`private.health_problems` 回傳現在有的狀況代號（依序）：`errors_spike`（過去 24 小時 critical 比前 7 天平均的 3 倍多，且至少 30 次；排程的不算）、`new_critical`（過去 24 小時出現前 30 天沒有的 critical 種類）、`cron_failed`（24 小時內有排程失敗）、`maintenance_missing`（每日維護 26 小時沒有 `daily_maintenance_ok`）、`weekly_missing`（`weekly_wake_ok` 超過 8 天）、`backup_stale`（Mac 的備份 2 天沒有 `backup_ok`；從沒回報過不算）、`data_mismatch`（`private.data_invariants` 有一項不是 0：紀錄和動態對不上、動態沒有來源、想做和動態對不上、時節卡和動態對不上、帳號少了設定或身分、封鎖了還是好友）。`app_config.errors_seen_at`（管理員最後一次打開錯誤紀錄）之前的不算：`errors_spike` 只數之後才第一次出現的；`new_critical` 要那一種在 24 小時內第一次出現的時間在它之後；`cron_failed` 的錯誤紀錄要最近一次在它之後（`cron.job_run_details` 的失敗照算）。沒狀況寫一筆 `health_ok`（info）；有狀況寫 `health_alert`（warning，`location` 是代號），並給每位啟用中的系統管理員一則 `system_alert` 通知（`alert_codes`、`item_count` 是狀況數），推播標題列出狀況、點了去後台總覽。三個排程的上次成功時間與過期的門檻只寫在 `private.scheduled_runs`，錯誤紀錄頁也從它讀。`admin_get_overview` 也回 `health_problems`，列在總覽的「待處理」與錯誤紀錄頁最上面。另一個狀況代號 `calendar_missing`（排在最後）：台灣時間 12 月，`calendar_days` 裡明年還沒有任何放假資料 |
| 喚醒與孤兒照片檔 | 每週（GitHub Actions，`weekly.yml`） | 喚醒測試與正式專案；呼叫 `maintenance` 清掉該刪的回報截圖與公開分享頁的預覽圖，以及資料庫沒有記錄、且超過 24 小時的照片檔（孤兒超過檔案總數一半時不刪，記一筆 critical；查清楚來源後，手動執行 `weekly.yml` 填 `allow_orphans`＝孤兒數，數字完全相同才刪，只套用在正式專案） |

每次執行的結果寫進 `error_logs`（`source: 'cron'`），後台的錯誤紀錄頁顯示。

## 十、共用套件的限制

`packages/core`、`dishes`、`ingredients`、`equipment`、`shared-types` 要同時在前端（Vite）與 Edge Functions（Deno）執行：

- 只用標準 ESM 與標準 Web API，不用 Node 專用的模組（`fs`、`path`、`Buffer` 等）。
- 不依賴只在瀏覽器存在的東西（`window`、`localStorage`）。
- 相對匯入一律寫 `.ts` 副檔名；Edge Runtime 相容 Deno 2.1。
- 兩邊各跑一次單元測試。

## 十一、建置順序

| 階段 | 先建 |
|------|------|
| 階段一開始 | **清理**：拿掉食材、廚具、購物清單、廚房與家人、食譜與收藏、大廚的點子與對話、口味地圖、食材正規化相關的表、函式、Edge Functions（`ai` 的使用者任務一起拿掉）、字典（過敏原、飲食限制、口味維度、題庫、舒肥與中心溫度表、美國加州與日本的地區資料）、多語系的結構（字典的 `LocalizedText` 改成一般字串、語言與地區的設定、ICU MessageFormat；介面文字仍集中在一個檔案，不做語言切換）；正式與測試專案的內容清掉（食譜、食材、照片檔等），帳號保留：`auth.users`、`user_profiles`、`user_identities`、`user_settings`、`entitlements`、`invites`、管理員與操作紀錄留著，測試者不用重新註冊（動手前先告訴使用者） |
| 階段一 | `dishes` 與字典匯入（含 `match_terms`）、`versions`、`cooks`、`cook_sources`（`ancestor`）、`ancestors` 與 `link`、`wishes`、`photos`（新的擁有者）、`cook_diffs` 與 `organize_cook`（AI 共用程式搬到 `_shared/ai/`）、`rate_counters`、`user_settings` 的新欄位；`save_cook`、`publish_cook`、`update_cook`、`star_cook`、`delete_cook`、`add_wish`、`my_dishes`、`version_history`；權限的自動化測試（只有本人的部分） |
| 階段二 | `friendships`、`friend_preferences`、`blocks`、`posts`、`comments`、`reactions`、`notifications`；`can_view_cook` 的場地規則與完整的權限測試；`feed_page`、好友代號、封鎖、邀請即成為好友、使用者發邀請；`unmatched_dish_names` 與後台字典審查；產品數據模組、回饋 |
| 階段二（2-36） | `wish_collections`、`wish_collection_items` 與它們的函式；`add_wish` 加 `p_collection_ids`；權限測試（只有本人、清單與想做要同一個人） |
| 階段三 | `try_laters`、`cook_sources` 的 `adopt`、`dish_change_stats`、`version_comparisons` 與 `compare_versions`、`comparison_for_cook`、`dish_page`、`search`、`lineage`、`emerge_dish`、公告 |
| 階段三（3-06b） | `push_subscriptions` 與 `push` |
| 試用期（2-116～2-121） | `dict_calendar` 的新格式、`calendar_days`、`seasonal_cards`、`posts.kind = 'seasonal'` 與可見規則；`seasonal_card_page`、`seasonal_card_months`；背景任務 `seasonal_calendar`、`seasonal_draft`；發佈與推播；後台的時節卡 |
| 試用期（2-144～2-147） | `dict_ingredient_guides`；`seasonal_links` 與背景任務；`seasonal_card_page` 加 `links`；後台拿掉與放回 |
| 試用期（2-140～2-142） | `share_links`、`share`、bucket `share-previews`；`join_requests`、`join_request_attempts` 與 `join_request` 通知 |
| 階段四 | 食曆與時節卡的「去年這時候」 |

## 十二、資料庫的複雜度與查詢效能

複雜的地方在函式，不在資料量：約 50 張表、300 個函式。可見範圍、同一道菜的配對、社交資訊都在資料庫算，好處是權限集中、前端少來回；代價是單一函式很長，一頁的成本會隨朋友數與歷史資料增加。

**比較重的查詢**

本機壓力測試的中位數：約 2 萬筆紀錄、4 千筆想做、6 萬個反應；看的人有 30 位好友、200 筆紀錄、40 筆想做。雲端比本機慢，只看相對大小。

| 查詢 | 時間 | 什麼會讓它變慢 | 要優化時的方向 |
|---|---|---|---|
| `my_wish_list`（想做頁的整份清單，大部分時間花在「也想做」「做過」） | 32 毫秒 | 自己的想做變多、好友的紀錄變多（只比對好友的紀錄，和全站有多少人無關） | 只算畫面上看得到的那一批 |
| `feed_page`（動態） | 30 毫秒 | 好友的歷史貼文變多：每次先取出全部候選再排序，才留一頁 | 照時間先取一小批候選，篩完不夠再往下取 |
| `my_friend_cards`（朋友卡片） | 27 毫秒 | 好友數與每位好友的紀錄數 | 先只取每位好友最近的幾筆 |
| `shared_dishes`（我們之間） | 17 毫秒 | 兩個人的菜兩兩配對 | 還不用 |

其他測過的讀取都在 11 毫秒以內。每分鐘的排程一次約 4 毫秒，不用處理。

**什麼時候動手**

- 每月看一次後台「效能」頁「依畫面」的**等資料**：動態或想做的 p75 超過 500 毫秒（至少 20 筆）時，先到 Supabase 後台的 Query Performance 看那個函式的平均時間與次數。函式本身慢才照上表優化；函式不慢，就是來回次數或網路，改減少前端一個接一個的讀取。
- 每次打開動態都會寫 `user_settings`（看過的位置、近況看到哪裡）。`pg_timezone_names` 每查一次要掃過全部的時區檔，所以時區是 `Asia/Taipei` 時不查；要在常跑的地方檢查時區，都照這樣做。
- 偶爾一次很慢、平常很快，多半是閒置後第一次讀取，不是查詢的問題。
- 沒到門檻不先改：這些函式都牽涉可見範圍，改錯的代價比慢一點高。改的時候要重跑權限測試。

**新增或改查詢時**

- 一頁的資料一次算完（傳一組 ID 進去），不要每一列各查一次。
- 留意成本跟著什麼長大：只跟這一頁的筆數有關最好，跟全部歷史資料有關的要寫進上表。
- 會讀好友全部紀錄的函式，用大量假資料在本機量過再合併。灌完資料先跑 `analyze`，不然數字會差好幾倍。
- 沒有索引的外鍵不用全部補，確定有查詢會用到才加；想做變多時先評估 `wishes.dish_id`。
