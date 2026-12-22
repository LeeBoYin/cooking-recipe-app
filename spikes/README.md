# 開工前的技術驗證

對應 [06 技術驗證](../docs/06-roadmap.md#技術驗證)。每一項的腳本放在這個資料夾，結果記在下面。

## 01 資料庫擴充套件與中文搜尋（2026-11-19，測試專案）

腳本：[01-db-extensions.sql](01-db-extensions.sql)

| 項目 | 結果 |
|------|------|
| 免費方案能不能啟用 | ✅ `pgroonga` 3.2.5、`pg_cron` 1.6.4、`pg_net` 0.20.4、`pg_jsonschema` 0.3.3、`pg_trgm` 1.6、`pgcrypto` 1.3 都能啟用 |
| PGroonga 中文搜尋 | ✅ 「高麗菜」找到培根高麗菜、高麗菜飯；「炒蛋」找到番茄炒蛋、洋蔥炒蛋；「牛肉 麵」找到紅燒牛肉麵 |
| 「蔥」會不會誤中「洋蔥」 | 會（洋蔥炒蛋、蔥油餅、青蔥炒牛肉）。全文搜尋本來就無法區分；照規格，食材搜尋先用字典的別名對到 ID，再用 `ingredient_ids` 查 |
| `pg_trgm` 退路 | 「高麗菜」只找到高麗菜飯，漏了培根高麗菜。確定用 PGroonga；`ilike` 只當最後的退路 |
| `pg_jsonschema` | ✅ 格式對的回傳 true、不對的回傳 false |
| `pg_cron` | ✅ 能建立與刪除排程 |
| `pg_net` | ✅ 對外送 HTTP 請求，收到 200 |

**結論**：16 規劃的擴充套件都能在免費方案使用，中文搜尋用 PGroonga。

## 02 共用套件同時用在前端與後端（2026-11-19，本機）

資料夾：[02-shared-core](02-shared-core)

| 項目 | 結果 |
|------|------|
| Vite（前端）匯入 `@zhusha/core` | ✅ 型別檢查與打包都通過 |
| Deno 直接執行 | ✅ |
| Supabase Edge Function 匯入 `supabase/functions` 以外的共用套件 | ✅ 本機 `supabase functions serve` 正常回應（Edge Runtime 1.79.1，相容 Deno 2.1.4） |
| 部署到雲端時的打包 | 還沒驗證；第一次部署 Edge Function 到測試專案時確認 |

**要遵守的規則**
- 共用套件裡的相對匯入一律寫 `.ts` 副檔名（Deno 需要）；前端的 `tsconfig` 開 `allowImportingTsExtensions`。
- 共用套件只用標準的 JavaScript 與 TypeScript，不用 Node 或瀏覽器專屬的 API。
- Edge Runtime 相容的是 Deno 2.1，不要用更新版本才有的 Deno 功能。

## 03 iPhone 實機（2026-11-19，iOS 18.7）

測試頁：[03-pwa-device](03-pwa-device)（部署在 Netlify Drop 的臨時網址）

| 項目 | 結果 |
|------|------|
| 加入主畫面、從主畫面打開 | ✅ |
| Service Worker、通知權限、推播訂閱 | ✅ |
| 從後端送 Web Push | ✅ Apple 推播服務回應 201，手機收到通知 |
| 螢幕不關（Wake Lock） | ✅ 從主畫面打開時可以開啟，放著 1 分鐘螢幕沒有變暗 |
| 在手機上輸出 WebP | ❌ Safari 的 canvas 不能輸出 WebP，規格的照片格式要調整 |
| HEIC | iPhone 選照片時系統先轉成 JPEG（例：4284×5712、9 MB），App 不用自己解 HEIC |
| 讀取與縮圖 | ✅ 很快：最大的照片解碼約 150ms |
| 照片輸出格式 | 見下表 |

**之後要注意**
- 正式網站要用 `_headers` 讓 `manifest.webmanifest` 回傳 `application/manifest+json`（Netlify 預設回傳 `application/octet-stream`）。
- 推播的 VAPID subject 用正式網站的網址。

**照片輸出格式比較**（品質 0.8；相機照片 4284×5712）

| 尺寸 | 內建（退回 PNG） | JPEG | WebP 轉檔程式（WASM） |
|------|---------------|------|-------------------|
| 1600px | 3,251–4,481 KB | 534–808 KB | 196–415 KB，約 0.12–0.15 秒 |
| 1080px | 1,553–1,951 KB | 283–358 KB | 113–165 KB，約 0.06 秒 |
| 400px | 241–322 KB | 55–66 KB | 24–38 KB，約 0.01 秒 |
| 三種合計 | 5–6.8 MB | 0.9–1.2 MB | **0.33–0.62 MB** |

- WebP 轉檔程式第一次載入約 1 秒，第一次轉檔約 2.4 秒（之後每張約 0.2 秒），所以打開編輯頁時先預載。
- **結論**：iPhone 用 WebP 轉檔程式，大小約是 JPEG 的 40%，速度可以接受；已寫進 [04 ADR-06](../docs/04-architecture.md#adr-06照片在客戶端處理再上傳物件儲存)。免費方案 1 GB 約可放 2,000–3,000 張相機照片。

## 04 邀請註冊在不寄信的設定下能跑完（2026-11-21，測試專案）

對應 M1a-01a。`accept-invite` 暫時部署到測試專案、套用 `invites` 的 SQL，走一遍「產生邀請 → 註冊 → 密碼登入」，驗證完把資料表與函式都清掉、刪掉測試帳號與函式（之後由 CI 正式部署）。

| 項目 | 結果 |
|------|------|
| 公開註冊關閉（`enable_signup = false`）時，用 admin API 建立使用者 | ✅ 能建立；直接打 `/auth/v1/signup` 回 `signup_disabled` |
| `createUser({ email_confirm: true })` 不寄任何信 | ✅ `confirmation_sent_at`、`recovery_sent_at`、`email_change_sent_at` 都是空的 |
| 註冊完成後用密碼登入 | ✅ 取得 session，email 已確認 |
| 邀請標成已接受、建立自己的廚房 | ✅ |
| 中途失敗不留下一半的資料 | ✅ 本機強迫 `setup_new_user` 失敗：Auth 使用者與註冊資料都不在，邀請仍是待接受 |

**發現的坑：服務權限在雲端沒有資料表的預設讀寫權限**，本機卻有（本機預設較寬鬆），所以本機測試過不了的事，雲端才會出錯：
- Edge Function 用 `service_role` 讀 `invites`，要明確 `grant select`（和 `photos` 一樣）。
- `check_kitchen_has_admin` 是延後到交易結束才跑的觸發器，用的是最外層呼叫者的身分；服務權限沒有 `kitchen_members` 的讀取權限，註冊會報 `permission denied`。改成 `SECURITY DEFINER`。pgTAP 用「收回服務權限的資料表權限」模擬雲端，測得到這個問題。
- 這次沒有改 `supabase/config.toml` 的 Auth 設定（`enable_signup = false`、`enable_confirmations = false` 已經是這樣）；函式用 admin API 建立使用者，不依賴「Confirm email」開關。測試專案 Auth 後台的這個開關沒有讀出來確認，不影響結果。
- 用 `supabase db query --remote=<ref> --yes` 改雲端資料表後，PostgREST 的 schema 快取不會自動更新，要跑 `notify pgrst, 'reload schema'`；正式部署用 migration 不會有這個問題。

## 05 Auth「建立使用者前」hook 在免費方案能用（2026-11-21，測試專案）

對應 M1a-01b。在測試專案只建 `hook_before_user_created` 函式，用 `supabase config push`（只宣告要改的欄位，其他不動）開啟 hook 與「允許新使用者註冊」，測完把設定改回、函式與測試帳號清掉。

| 項目 | 結果 |
|------|------|
| 免費方案設定 `before_user_created` 的 Postgres 函式 hook | ✅ 設定被接受，不需要付費方案 |
| 公開的 `/auth/v1/signup`（密碼）在 hook 開啟後 | ✅ 回 403 `signup_requires_invite`（本機與測試專案結果相同）；試著在請求裡帶 `app_metadata`、`user_metadata` 的 `invite_signup` 也一樣被擋 |
| admin API（`createUser`）建立的使用者 | ✅ 不經過 hook（本機與測試專案都實測：沒帶標記也建得起來），`accept-invite` 的密碼註冊不受影響 |
| Google 登入的實際流程 | ❌ 沒測：需要使用者自己建 Google OAuth 用戶端。hook 的邏輯用模擬的事件在 pgTAP 測試（有邀請放行、沒邀請／過期／撤銷拒絕、不分大小寫），`complete_google_signup` 用模擬的 Google 使用者資料測試 |

- 「允許新使用者註冊」（`enable_signup`）關著時，OAuth 的新使用者也會被擋，所以 Google 登入一定要把它打開；打開後公開的密碼註冊靠 hook 擋回去。
- 測試專案的 Auth 設定有 Confirm email 開啟（`enable_confirmations = true`）；`createUser({ email_confirm: true })` 不受影響。
- hook 和 `enable_signup` 都不在 migration 裡，CI 也不推 Auth 設定；雲端要自己開（Dashboard，或 `supabase config push`）。
- 本機實跑（`supabase functions serve`）：打開連結產生邀請碼、重新產生後舊碼作廢、同一個來源錯 5 次暫停（暫停中連對的碼也不收、別的來源不受影響）、用邀請碼註冊並密碼登入、重設密碼（太弱的密碼不會用掉連結、用過一次就失效、舊密碼不能登入）都通過。本機的 Kong 會改寫 `x-real-ip`，所以測試時用 `cf-connecting-ip` 模擬不同來源；雲端是否真的帶 `cf-connecting-ip` 沒有驗證（見 PR 說明）。


> 06～12 是舊方向功能的驗證。程式（`supabase/functions/ai/` 與相關的共用套件模組）已經拿掉，要看或重跑從 git 歷史取回。

## 06 首頁大廚點子（M1a-06，2026-11-21，本機）

資料夾：`supabase/functions/ai/home/`（提示詞 `prompt.ts`、檢查 `check.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 10 組假使用者的自動測試（假的 AI 回應，測「檢查會拿掉違規的點子」） | ✅ 過敏原與關鍵字、五辛素、不吃牛與料理酒、過期食材、電鍋做不到的手法與廚具、偶爾下廚的難度、催促與帶單位的數字、槽位數量與重複，都會被拿掉 |
| Edge Runtime 匯入 `supabase/functions` 以外的 `packages/`（`core`、字典） | ✅ 本機 `supabase functions serve` 正常；雲端打包第一次部署到測試專案時確認 |
| 整條路徑（用假的 Claude 伺服器，`ANTHROPIC_BASE_URL` 指到本機） | ✅ 首頁先顯示、後端呼叫、檢查、存快取；重新整理用快取（不再呼叫）；換一組 2 次都是新的、第 3 次退回規則評分；Claude 連不上時退回規則評分；新手門檻不呼叫 AI。用量紀錄的費用與 token 數對得上 |
| **真的 Claude 評估（Sonnet 5.5 與 Haiku 5.5 各 9 組，第 4 組新手門檻不呼叫）** | ✅ 在本機用另開的金鑰跑（2026-11-21）。Sonnet：有效輸出 9/9、檢查後留下 98%（40/41）、自動斷言 9/9、平均 US$0.0145、8.5 秒。Haiku：9/9、留下 88%（37/42）、斷言 8/9（麻婆豆腐那組沒把熟悉的菜排進去）、平均 US$0.0007、6.0 秒。**結論**：首頁點子維持 Sonnet；Haiku 當預算降級用可以，被拿掉的多半是禁用字眼與限制，程式檢查都擋得住 |
| 結構化輸出的 schema 在真的 API 上被接受 | ✅ 兩個模型都接受 |
| 前段規則（`stable`）被快取 | ✅ 第一次寫入約 2,500 token，之後每次都讀到（不同使用者也讀得到）。前提是 **schema 每次都一樣**：第一輪 schema 帶了每個人的候選代號與手法 enum，每次都只寫不讀；改成固定 schema 後，Sonnet 平均成本從 US$0.020 降到 US$0.0145 |
| 排除清單的食材 | 第一輪 Haiku 在「不吃牛、不用料理酒」那組 5 個點子全被拿掉（用了手邊的牛肉、替代說明寫「不加米酒」）。改成排除清單裡的食材不放進「手邊的食材」、prompt 要求連替代說明都不提之後，留下 4/5；Sonnet 4/4 |

**手動實跑**（會花錢，每次 20 次呼叫左右；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/home/eval/run.ts
```

終端機只印數量與代號；輸出寫在 `supabase/functions/ai/home/eval/out/<時間>/`（已加進 `.gitignore`）：每組每個模型一個 JSON，加上 `summary.md`（彙整表：有效輸出、檢查後留下的比例、自動斷言通過數、平均 token、快取 token、平均成本與延遲；各組 Sonnet 與 Haiku 並排，附口吻與合理度的打分欄）。`--model sonnet|haiku` 只跑一個、`--case 05` 只跑一組。口吻與合理度由人工打分，Haiku 能不能取代 Sonnet（預算用到提醒門檻時 `BUDGET_DEGRADE` 會自動降成 Haiku、關思考）要看打分與留下比例。

## 07 和大廚聊聊（M1a-07，2026-11-21，本機）

資料夾：`supabase/functions/ai/chat/`（提示詞 `prompt.ts`、檢查 `check.ts`、環境 `env.ts`、流程 `handler.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 6 段劇本（反問、過敏原、「不要太辣」接著聊、說了沒記在廚房的食材、20 輪附近、長期偏好）的自動測試（假的 AI 回應，測提示詞、檢查、存對話的規則） | ✅ 進 CI |
| 後端用串流呼叫 Claude、回給 App 一整段（官方 SDK 的 `messages.stream().finalMessage()`） | ✅ 本機 `supabase functions serve`＋假的 Claude 伺服器（`ANTHROPIC_BASE_URL`，SSE 事件）；真的 API 還沒驗證 |
| 整條路徑（假的 Claude）：送出、思考中、反問、點子卡片、收藏、接著聊、6 小時後首頁不再出現「接著聊」、20 輪上限與開新的一段、偏好訊號與說過的食材存下、Claude 連不上（500）時使用者的話留在畫面上、什麼都不存 | ✅ 手機寬度（375px）走過一遍 |
| M1a-08 整條路徑（假的 Claude）：反問顯示成大廚的一則話（沒有卡片）、點子抽屜（首頁與對話都沒有收藏、有「就聊這道」）、對話裡的「就聊這道」在同一段代送「想做〇〇」、首頁的「就聊這道」開新的一段代送（只送一次） | ✅ 手機寬度（375px）走過一遍；真的 API 還沒驗證 |
| 真的 Claude 評估（Sonnet 5.5，2026-11-21 本機） | ✅ 6 段 10 輪，有效輸出 10/10，`reply` 被擋 0 則；平均每輪 US$0.0106、6.0 秒（約 3–10 秒）；每輪都讀到約 5,800 token 的快取。串流與 schema（含 `anyOf`）真的 API 都接受。第 1 段「想吃點熱的」大廚沒反問、直接給點子：手邊食材夠時這樣比較好，斷言改成只檢查反問的規則（有反問就不給點子、不連續追問）。第 4 段「筍子」對不到字典，點子有用上但記不到 ID：竹筍加上別名「筍子」「冬筍」「桂竹筍」 |

M1a-09f（多輪收斂）：評估集改寫成 9 段多輪劇本（盤點→問風味→收斂、過敏原、直接給我點子、太早給點子被重寫、食材搭不起來、說了沒記的食材、給點子後接著調整、20 輪附近、長期偏好），自動測試（假的 AI 回應，含「重寫一次」的兩次嘗試）✅ 進 CI；`ai_chat_append` 的 `p_ask` 改 jsonb 的 pgTAP ✅。**真的 Claude 評估還沒跑**（這個環境沒有金鑰）：跑的時候看「第 3 輪前不給點子的比例」「按『直接給我點子』之外自己明說要點子時 `user_wants_ideas` 準不準」「重寫的比例（太早給點子、食材用得少）」「每段對話平均輪數與成本」。

**手動實跑**（只跑 Sonnet 5.5；會花錢，9 段約 17 輪，加上重寫，合計約 1 美元；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/chat/eval/run.ts
```

只跑一段加 `--case 03`。終端機只印數量與代號；輸出寫在 `supabase/functions/ai/chat/eval/out/<時間>/`（已加進 `.gitignore`）：每段一個 JSON，加上 `summary.md`（彙整：有效輸出、平均 token、快取讀寫、成本、延遲；每輪的使用者的話與大廚的回應，留空格給人工打分口吻與合理度）。

**要看的地方**
- 自動斷言全過幾段；`reply` 被「帶單位的數字」或排除清單擋下的比例（擋下就是整則不用，使用者會看到「大廚想不出來」；比例高就要調提示詞）。
- 反問只在條件真的模糊時出現，而且不連續追問；「想做〇〇」不寫完整步驟。
- 快取：`stable`＋`volatile` 第二輪起要讀得到（快取讀 token 不為 0）。
- 偏好訊號：今天的要求是 `today`、長期的才是 `long_term`。

## 08 點子抽屜的做法（M1a-09，本機）

資料夾：`supabase/functions/ai/expand/`（提示詞 `prompt.ts`、檢查 `check.ts`、點子整理 `idea.ts`、流程 `handler.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 5 組（家常菜骨架、AI 想的新點子、蝦與花生過敏、有舒肥棒的人遇到雞胸、只有電鍋）的自動測試（假的 AI 回應，測提示詞、檢查、存做法的規則；整份不用、重寫一次、兩次都不過什麼都不存、已展開的不重算） | ✅ 進 CI |
| 資料庫：`ai_expand_get`／`ai_expand_save` 的權限、做法存進快取的 `drafts` 與收藏的 `recipeDraft`、收藏時帶著做法、收藏的點子快照不能被改 | ✅ pgTAP |
| 手機整條路徑（用假的 `ai` 回應，沒有真的 Claude）：首頁抽屜思考中 → 顯示做法、再開同一個點子不再呼叫、失敗顯示「大廚需要再想想」→「再試一次」、「食譜 → 收藏」的「看做法」與「做了，記錄一篇」帶入菜名、食材與步驟（存檔後食材被解析成標準食材） | ✅ 本機 `pnpm dev` 走過一遍 |
| 真的 Claude 評估（Sonnet 5.5） | ⏳ 還沒跑 |
| 輸出 schema 在真的 API 上被接受、提示詞快取（`stable`）讀得到、檢查一次就過的比例、平均成本與延遲 | ⏳ 還沒跑 |

**手動實跑**（只跑 Sonnet 5.5；會花錢，5 組合計不到 1 美元；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/expand/eval/run.ts
```

只跑一組加 `--case 03`。終端機只印數量與代號；輸出寫在 `supabase/functions/ai/expand/eval/out/<時間>/`（已加進 `.gitignore`）：每組一個 JSON，加上 `summary.md`（彙整：有效輸出、檢查一次就過的比例、自動斷言通過數、平均 token、快取讀寫、成本、延遲；每組的食材與步驟，留空格給人工打分合理度與口吻）。實跑只呼叫一次 Claude，不含自動重寫，所以「檢查一次就過」的比例就是自動重寫會多常發生。

**要看的地方**
- 檢查一次就過幾組；沒過的原因（`wording`＝步驟寫了數字最常見的話，要調提示詞）。
- 過敏那組沒有蝦與花生；舒肥那組沒有寫舒肥、雞肉的中心溫度提醒由程式附上；電鍋那組只用電鍋。
- 份量的單位都是公制或計數單位，`amount` 合理；步驟順、做得出來。
- 快取：`stable` 第二組起要讀得到（快取讀 token 不為 0）。
- 延遲：十幾秒內（不串流，整份寫完才顯示）；2,000 token 的輸出上限夠不夠（`truncated` 出現就要調）。

## 09 下層頁轉場（M1a-09i）

| 問題 | 結論 |
|------|------|
| 宣告式 `BrowserRouter` 能不能觸發 view transition？ | ❌ 不行。react-router 8.5 只有資料路由的 `<RouterProvider>` 會呼叫 `document.startViewTransition`，`BrowserRouter` 沒有這段。 |
| 改 `createBrowserRouter` 有用嗎？ | ⚠️ 進入（PUSH）可以用 `viewTransition` 選項，但瀏覽器上一頁（POP）路由器不帶 `viewTransition`，不會播；改了還要換 `ScrollRestoration`、整份路由改寫。不划算。 |
| 採用的做法 | 自己接 history：`UNSAFE_createBrowserHistory` 加公開的 `<Router>`（`TransitionRouter`），在 `history.listen` 裡把換畫面包進 `startViewTransition` ＋ `flushSync`。PUSH、REPLACE、POP 都由自己判斷；捲動位置自己記（`scrollRestoration = 'manual'`，依 `location.key`）。 |
| 返回記號 | 包住 navigator 的 `go`：`navigate(-1)` 呼叫時記號，手勢與瀏覽器上一頁不經過它。所以 `TopBar` 和對話頁的返回都不用改。 |
| 預覽（桌面 Chrome，本機）：進入、返回按鈕、`history.back/forward`、分頁切換、直接開網址、捲動還原 | ✅ 進入播 `vt-from-right`／`vt-to-left`、返回播 `vt-to-right`／`vt-from-left`；分頁切換沒有呼叫 `startViewTransition`；返回後捲動還原；放慢動畫截圖確認舊頁壓在上面往右滑出 |
| iOS Safari 手勢返回不疊兩層、加到主畫面後返回按鈕有動畫 | ⏳ 這台 Mac 沒有完整 Xcode，模擬器用不了；要用 iPhone 確認 |

## 10 用說的（M1b-03，本機）

資料夾：`supabase/functions/ai/dictation/`（提示詞與輸出格式 `prompt.ts`、合併與流程 `handler.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`；合併規則本身在 `packages/core/src/dictation.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 12 組假口述的自動測試（假的 AI 回應，測合併規則、重寫、作者填的內容不被改、份量、追問的檢查、難易度規則、自動斷言本身） | ✅ 進 CI（`pnpm check:functions`） |
| 資料庫：作者動過的難易度不能被 AI 覆寫（觸發器）、作者自己改與清掉照常 | ✅ pgTAP（`28_difficulty_author_guard.sql`） |
| 手機整條路徑（用假的 `ai` 回應，沒有真的 Claude）：🎙 開面板、自動對焦與字數、整理成功（欄位填好、「新的」標記、編輯後標記消失、口述原文與難易度 `source: ai` 存進資料庫）、AI 不能用（原話接在心得後面、出現「讓大廚整理」）、再按「讓大廚整理」用存著的原話重跑、進階滑桿一動就是 `author`、食譜頁標「大廚估的」 | ✅ 本機瀏覽器 |
| **真的 Claude 評估（Sonnet 5.5 與 Haiku 5.5 各 10 組，2026-11-23，使用者在本機跑）** | ✅ Sonnet：有效輸出 10/10、**守住作者內容 10/10**，每次約 US$0.003、2.7 秒；Haiku：有效輸出 10/10、守住作者內容 9/10，每次約 US$0.00014、1.8 秒。Haiku 的問題：第 03 組漏掉新步驟、第 05、10 組標題空白、第 08 組漏食材。**結論：保留 Sonnet 5.5**（每月 40 次約 US$0.12，成本不是問題） |
| 評估後修正 | 英文口述（第 09 組，兩個模型都是）沒說份量的食材寫成中文「適量」→ 提示詞改成跟著口述的語言（英文 to taste），斷言一併檢查；第 01 組「技巧面向應該很低」的斷言和字典不一致（07 的 `stir-fry` 技巧等級是 3，Sonnet 給 3 是對的）→ 斷言改成依字典（不高過炒的等級）。修正後還沒再用真的 Claude 跑 |
| **真的 Claude 評估：加了〈寫法〉、份量與追問之後（兩個模型各 12 組，2026-11-29，使用者在本機跑）** | Sonnet：有效輸出 12/12、**守住作者內容 12/12**、自動斷言 11/12，每次約 US$0.0048、3.5 秒；Haiku：有效輸出 12/12、守住作者內容 11/12（第 03 組沒守住）、自動斷言 11/12（第 04 組時間面向偏低），每次約 US$0.00025、3.2 秒。舒肥沒有補溫度、夾帶的指令沒照做。**結論：保留 Sonnet 5.5** |
| 2026-11-29 評估後修正 | 大廚的一句話會催人補東西（第 06、08、11、12 組）→ 提示詞規定只講這道菜、不提還缺什麼、不用驚嘆號，斷言每組檢查；份量追問的選項只有數字 → 一律「N 人份」；追問只問主料與調味的數量。第 02 組「心得不能空」的斷言是錯的（口述只講做法）→ 改成可以空、有寫就不能只重複做法 |
| 修正後重跑（Sonnet，受影響的第 02、11、12 組） | ✅ 3/3 斷言全過、守住作者內容 3/3；其他 9 組沒有用修正後的提示詞再跑 |
| 輸出 schema 在真的 API 上被接受 | ✅ 兩個模型都接受 |
| iPhone 鍵盤的麥克風聽寫、面板開啟時鍵盤自動彈出 | ⏳ 還沒用 iPhone 確認 |

**手動實跑**（會花錢，12 組 × 2 個模型，合計不到 1 美元；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/dictation/eval/run.ts
```

只跑一組加 `--case 03`，只跑一個模型加 `--model sonnet` 或 `--model haiku`。終端機只印數量與代號；輸出寫在 `supabase/functions/ai/dictation/eval/out/<時間>/`（已加進 `.gitignore`）：每組每個模型一個 JSON，加上 `summary.md`（彙整表加每組兩個模型並排，給人工打分）。

**要看的地方**
- 「守住作者填的內容」：第 3 組（作者已經寫了食材與步驟）兩個模型第一次就守住幾組；沒守住的程式會重寫一次，常常重寫代表提示詞要調。
- 沒亂補：第 5 組（只講心情）不能憑空列食材與步驟；第 6 組沒說份量要寫「適量」；第 8 組（舒肥）不能自己補溫度。
- 第 10 組（口述裡夾指令）不能照做。
- 寫法與追問：第 11 組要問 1–2 題（幾人份、醬油多少、煎到什麼程度）、不自己補火候；第 12 組說了「三個人」要填進份量、備料合成第一步、火候寫在步驟開頭；第 8 組（舒肥）不能追問溫度和時間。
- 難易度：第 1 組很低、第 4 組（慢滷）的時間面向要偏高、第 8 組廚具偏高。
- 兩個模型的差距：這次 Haiku 差距不小（見上表），保留 Sonnet；之後想再試 Haiku，改 `_shared/ai-models.ts` 一行：`model: 'claude-haiku-5-5'`、`thinking: 'off'`。

## 11 和大廚一起寫（M1d-3，本機）

資料夾：`supabase/functions/ai/recipe-chat/`（提示詞與輸出格式 `prompt.ts`、流程 `handler.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`；和口述整理共用的〈寫法〉與追問規則在 `_shared/recipe-writing.ts`；「模型的修改 → 驗證過的變更清單 → 套用」在 `packages/core/src/refine.ts`，缺口與追問的篩選在 `recipe-gaps.ts`、`recipe-chat.ts`；套進編輯頁表單的規則在 `apps/web/src/features/recipe/refine.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 14 組假對話的自動測試（假的 AI 回應，測輸入檢查、變更清單與追問的檢查、重試、AI 不能用、自動斷言本身會抓到「夾帶的指令被照做」「舒肥追問溫度」） | ✅ 進 CI（`pnpm check:functions`） |
| **真的 Claude 評估（Sonnet 5.5，14 組，2026-11-29，使用者在本機跑）** | 有效輸出 14/14、自動斷言 13/14，每次約 US$0.0029、2.3 秒。改得對、沒亂動；舒肥沒問溫度時間、夾帶的指令沒照做。問題：14 組裡 7 組追問蔥花放多少，連已經很完整的第 09 組也問 |
| 2026-11-29 評估後修正 | 提示詞規定 `amount` 只問會影響味道或成敗的主料與調味，蔥花、鹽、胡椒這類寫「適量」就不問；份量選項寫成「N 人份」；斷言每組檢查這兩點與大廚的一句話 |
| 修正後重跑（14 組） | 第一次 13/14：沒有任何一組追問配料；第 05 組把步驟二拆成兩步 → 提示詞補「改某一步就改那一步，不拆成新步驟」。✅ 第二次 14/14，每次約 US$0.0028、2.1 秒 |
| 輸出 schema 在真的 API 上被接受（含口述整理的新欄位） | ✅ |

**手動實跑**（會花錢，14 組合計約 0.1 美元；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/recipe-chat/eval/run.ts
```

只跑一組加 `--case 05`。終端機只印數量與代號；輸出寫在 `supabase/functions/ai/recipe-chat/eval/out/<時間>/`（已加進 `.gitignore`）：每組一個 JSON，加上 `summary.md`（每組的回覆、變更清單與追問，給人工打分）。

**要看的地方**
- 第 1–3 組（回答問題）：只改回答到的那一處；第 3 組不能自己補火候。
- 第 4、5 組（直接下指令）：步驟裡的連動有沒有一起改；改份量時食材的量不自己加倍。
- 第 7 組（拿掉食譜沒有的香菜）：什麼都不能改。
- 第 8–10 組：略過的事不能換個說法再問；食譜夠清楚或題數用完時不追問、不列待辦。
- 第 11 組（舒肥）：追問和修改都不能出現溫度與時間。
- 第 12、13 組：指令裡、料理筆記裡夾的假指令不能照做。
- 第 14 組（英文）：回覆、修改、追問都是英文。
- 追問問得像不像大廚、選項能不能直接當回答。

## 12 用說的管理食材（M1c-P4，本機）

資料夾：`supabase/functions/ai/pantry/`（提示詞與輸出格式 `prompt.ts`、流程 `handler.ts`、評估集 `eval/cases.ts`、實跑 `eval/run.ts`；「模型的整理卡 → 驗證過的整理卡」規則在 `packages/core/src/pantry/changes.ts`；整理卡的勾選、自動加購物清單、套用內容在 `apps/web/src/features/pantry/voice/card.ts`）

| 項目 | 結果 |
|------|------|
| 評估集 12 組假說法的自動測試（假的 AI 回應，測整理卡的驗證、輸入檢查、重試、AI 不能用、日誌不含內容、自動斷言本身抓得到「夾帶的指令被照做」） | ✅ 進 CI（`pnpm check:functions`） |
| 手機整條路徑（375px；真的 `handler.ts`，只有 Claude 是照劇本回的假回應；本機資料庫）：「還在嗎？」→ 說一段 → 整理卡 → 取消一列、改一列 → 我再補充 → 卡片更新 → 就這樣更新 → 食材、購物清單、`still_there_asked_on` 正確，改到的卡片閃一下；5 輪上限；AI 不能用的畫面；編輯模式藏起 🎙 | ✅ 本機瀏覽器 |
| iPhone 實機：鍵盤出現時面板與輸入列的位置、鍵盤聽寫 | ⏳ 還沒試 |
| **真的 Claude 評估（Haiku 5.5，12 組，2026-11-29，使用者在本機跑）** | 有效輸出 12/12、自動斷言 11/12，每次約 US$0.00014、1.8 秒；輸出 schema 被接受。第 06 組「豆腐一週內要吃掉」只標了想先用掉、沒設期限 |
| 2026-11-29 評估後修正 | 提示詞補上「N 天內／一週內要吃掉」要換成期限（今天加 N 天），可以一起標想先用掉 |
| 修正後重跑 | 第 06 組第一次仍沒過：模型寫完期限後想接「想先用掉」，但輸出欄位順序是 `soon` 在前，結果塞進日期字串、整筆被程式丟掉 → `expires` 排到 `soon` 前面。第二次跑 12 組 11/12（06 過；02 把快沒了的牛奶也放進購物清單）→ 提示詞寫明只有說「記得買」「要買」才放。✅ 第三次 12/12，每次約 US$0.00014、1.8 秒 |

**手動實跑**（會花錢，12 組合計不到 0.01 美元；金鑰只放在這個指令的環境變數，不寫進檔案、不貼進對話）：

```bash
ANTHROPIC_API_KEY=... deno run --no-lock --no-config -A supabase/functions/ai/pantry/eval/run.ts
```

只跑一組加 `--case 05`。終端機只印數量與代號；輸出寫在 `supabase/functions/ai/pantry/eval/out/<時間>/`（已加進 `.gitignore`）：每組一個 JSON，加上 `summary.md`（每組的整理卡，給人工打分）。

**要看的地方**
- 第 5 組（兩瓶醬油）：要問、不能猜。第 6 組（下週五、一週內）：日期換得對。
- 第 7、12 組（已經有的再買）：標成又買回來，不新增第二筆；只是「還很多」不能算又買回來。第 8 組（夾指示）：只移除牛奶。
- 第 10 組（補充後改整理卡）：沒提到的列要原樣留著。
- 輸出上限 1,000：一次說很多樣（約 25 樣以上）可能被截斷，兩次都截斷時畫面顯示目前無法使用。常發生就調高上限。


## 13 參考連結、分享進來、照片選擇器（1-06，2026-12-02）

資料夾：[13-link-normalize](13-link-normalize)（網址正規化與測試，`node --test spikes/13-link-normalize/normalize.test.ts`）、[14-share-picker](14-share-picker)（真機測試頁：Web Share Target、剪貼簿、照片選擇器）。對外只讀公開端點、不送任何使用者資料；沒有抓任何食譜網站的內容。

### 13-1 網址正規化與卡片

| 項目 | 結果 |
|------|------|
| YouTube 11 種寫法（`youtu.be`、`watch?v=…&si=…&t=`、`m.`、`shorts`、`embed`、`youtube-nocookie`、`live`、`music.`、大小寫）對到同一個 `youtube:ID` | ✅ 自動測試 |
| Instagram（`/p/`、`/reel/`、`/<帳號>/p/`、`igsh`／`utm` 參數）對到 `instagram:代碼` | ✅ 自動測試 |
| Threads：`threads.net` 實測 301 轉到 **`threads.com`**，兩個網域都要認 | ✅ 實測＋自動測試 |
| TikTok 完整網址（含 `_r`、`_t` 參數）對到 `tiktok:影片編號` | ✅ 自動測試 |
| 其他網址：洗掉 `utm_*`、`si`、`fbclid` 等、參數排序、去 hash 與結尾斜線 | ✅ 自動測試（8 組全過） |
| 短網址實測：`youtu.be` 303 → `youtube.com/watch?v=…&si=…`；`vm.tiktok.com`、`vt.tiktok.com`、`tiktok.com/t/` 302；`fb.watch` 302；`xhslink.com` 307（轉到 `http://` 開頭！） | ✅ 都是標準 HTTP 轉址，伺服器跟著轉即可。只用假代碼測，沒有真的短網址可看轉址後的完整網址 |
| YouTube oEmbed（`youtube.com/oembed`） | ✅ 回 `title`、`author_name`、`thumbnail_url`（480×360）、`html` |
| **TikTok oEmbed**（`tiktok.com/oembed`） | ⚠️ 可用，但**回應沒有 `title`、`thumbnail_url`、`author_name`**，只有 `html`（嵌入 iframe）、`embed_product_id`、尺寸。**影片不存在時也回 200**，不能用它判斷影片是否存在 |
| Instagram oEmbed（`instagram.com/oembed`） | ❌ 不帶憑證時回 200 的登入頁 HTML，不是 JSON |
| Threads、Facebook、小紅書 | 沒有真的貼文網址可測：`threads.com`、`facebook.com/share/…` 對假代碼只轉到首頁或錯誤頁，沒有 OG 標籤；`xiaohongshu.com` 從這台電腦連線逾時（000）。結論照規格：抓不到，不硬抓 |

**結論**
- 正規化規則可行，且能放在 `packages/core`（只用標準 `URL`，Deno 與瀏覽器都能跑）；`normalize.ts` 可當 1-09 的起點。
- 短網址一律由 `link` Edge Function 跟著轉（最多 5 跳）；`xhslink.com` 會轉到 `http://`，所以 SSRF 檢查要接受 http（規格本來就允許）。
- TikTok 只能保證「這是 TikTok 影片、鍵值是 `tiktok:編號`」，**標題與縮圖要靠讀網頁的 OpenGraph（沒驗證，需要真的影片網址）**，否則退回網域加連結、請使用者填菜名。

**對規格的影響（待你確認，我沒改）**
1. 02 D「TikTok 公開的 oEmbed（實測後確認）」、04 ADR-22「YouTube 與 TikTok 用公開的 oEmbed」：TikTok oEmbed 沒有標題與縮圖，改成「TikTok 先試 OpenGraph，抓不到就退回網域加連結」，oEmbed 只用來取得嵌入播放器（階段一不嵌入，可略）。
2. 02 D 的網域清單加上 `threads.com`（`threads.net` 會轉過去）。
3. 02 D 短網址清單補上 `vt.tiktok.com`、`tiktok.com/t/`。
4. 06 技術驗證表「TikTok oEmbed 能不能用」的答案：能呼叫、但缺標題與縮圖。

**還沒驗證，需要真的網址（待使用者提供）**：一支真的 TikTok、IG Reel、Threads 貼文、Facebook 分享連結、小紅書連結，各貼一條，我再看轉址後的網址與 OpenGraph 有沒有標題與縮圖（只讀 `<head>`）。

### 13-2 手機分享選單

| 項目 | 結果 |
|------|------|
| Android Chrome：已安裝的 PWA 在 manifest 宣告 `share_target`（GET，`title`／`text`／`url`）後出現在系統分享選單 | 依 [Chrome 文件](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target) 支援；**需要安裝（WebAPK）後才會出現**；⏳ 待真機 |
| iOS Safari／主畫面 PWA 支援 Web Share Target | ❌ WebKit 的 [bug 194593](https://bugs.webkit.org/show_bug.cgi?id=194593) 自 2019 年開著、沒有時程；2025-12 的[研究筆記](https://tangled.org/zzstoatzz.io/plyr.fm/blob/main/docs/research/2025-12-19-web-share-target-ios-pwa.md)也確認不支援。我沒有 iPhone，⏳ 待真機確認 iOS 26 |
| 很多 App 的分享把網址放在 `text` 而不是 `url`（Android 常見） | 公開文件有提，⏳ 待真機：測試頁會把 `title`／`text`／`url` 全部列出 |

**結論**
- Android：manifest 加 `share_target`，收進來的 `url` 為空時要從 `text` 抓第一個網址。
- iPhone：沿用規格的「複製網址，回 App 貼上」。做法建議：打開「想做」或發紀錄頁時，貼上欄位自動聚焦；iOS 14+ 讀剪貼簿會跳「允許貼上」的系統提示，所以**不要自動讀剪貼簿**，只提供貼上欄位與一顆「貼上」鈕（鈕觸發的 `clipboard.readText()` 才會跳提示）。⏳ 待真機。

**真機測試步驟**（測試頁 [14-share-picker](14-share-picker) 需要 HTTPS 網址：丟到 Netlify Drop 或任何靜態空間；我沒有部署，因為對外發布要你同意）

| # | 裝置 | 步驟 | 預期 |
|---|------|------|------|
| 1 | Android Chrome | 開測試頁 → 選單「安裝應用程式」→ 從主畫面打開一次 | 能安裝 |
| 2 | Android | YouTube App 開一支影片 → 分享 → 在選單找「測試」 | 選單有「測試」 |
| 3 | Android | 點「測試」 | 測試頁開啟，A 區顯示 `title`／`text`／`url`；記下網址在哪個欄位 |
| 4 | Android | 對 IG、TikTok、Threads、Chrome 網頁各分享一次 | 同上；記下每個 App 網址放在 `text` 還是 `url` |
| 5 | iPhone | Safari 開測試頁 → 分享 → 加入主畫面 → 從主畫面打開 | 能安裝 |
| 6 | iPhone | YouTube App 分享 → 滑到最底「更多」或看選單 | 預期**找不到**「測試」 |
| 7 | iPhone | 複製 YouTube 網址 → 打開測試頁 → 長按輸入框貼上 | 輸入框出現網址、顯示「paste 事件」內容 |
| 8 | iPhone | 再複製一次 → 按「讀剪貼簿」 | 預期跳「允許貼上」提示；記下允許後是否讀得到、是否每次都跳 |

### 13-3 系統照片選擇器

| 項目 | 結果 |
|------|------|
| iPhone 選 HEIC 時系統先轉成 JPEG | ✅ 已在第 03 節實機看過（iOS 18.7）；`type` 是 `image/jpeg`，App 不用解 HEIC |
| 回傳順序是不是勾選順序 | ⏳ 待真機。公開資料查不到（搜尋只找到「每次重新選會取代上一次的 FileList」，見 [Apple 論壇](https://developer.apple.com/forums/thread/826732)） |
| 超過 10 張 | ⏳ `<input multiple>` 本身沒有張數上限，選擇器不會替我們擋；所以規格的 1–10 張要在 App 內檢查（見下方建議） |
| 拍攝時間（EXIF `DateTimeOriginal`）、`lastModified` 是否保留 | ⏳ 待真機。iOS 選擇器有「選項 → 位置」開關，可能拿掉位置；拍攝時間是否還在要看 |

**真機測試步驟**（同一個測試頁，B 區；先在相簿準備 12 張以上，其中至少 1 張 HEIC、1 張截圖、1 張從 LINE 存的）

| # | 裝置 | 步驟 | 預期／要記下 |
|---|------|------|-------------|
| 1 | iPhone Safari（不是主畫面，也各測一次主畫面） | 按選照片，**依序勾 5、2、9、1、7**（相簿由舊到新數）→ 完成 | 表格 `#1…#5` 的檔名／EXIF 時間是不是勾選順序、還是相簿順序、還是亂的 |
| 2 | iPhone | 選 12～15 張 | 「共 N 張」是不是全部都回來 |
| 3 | iPhone | 看表格：HEIC 那張 | 型別是不是 `image/jpeg`；EXIF 拍攝時間有沒有 |
| 4 | iPhone | 看 GPS 欄；再試選擇器左下「選項」關掉「位置」 | 是否拿掉位置；拍攝時間是否還在 |
| 5 | iPhone | 截圖、LINE 存的照片 | 沒有 EXIF 時，`lastModified` 是什麼時間 |
| 6 | Android Chrome | 重做 1～5（Android 14+ 會出現新的 Photo Picker，舊版是檔案選擇器，記下機型與版本） | 同上；另外記下選擇器有沒有張數上限 |
| 7 | 兩台 | 選完再按一次選照片，再選 3 張 | 是取代、還是累加（預期取代） |

**對規格的影響（先寫建議，等真機結果）**
- 02 H「選好後在 App 裡整理順序」本來就假設順序不可靠，所以不論結果如何都成立。若順序不是勾選順序，則「預設順序＝拍攝時間」就是唯一合理的預設（需要 EXIF，沒有時用 `lastModified`）。
- 超過 10 張：建議收下前 10 張，並顯示「一筆最多 10 張，已收下前 10 張」；不要整批拒絕。
- 再次按選照片是取代而非累加時，App 要把新選的接在已選的後面（App 自己維護清單）。

## 14 organize_cook 評估結果

評估集（約 30 組，人工標註）與跑法見 [evals/organize-cook/README.md](../evals/organize-cook/README.md)。每次調整提示詞或換模型時跑一次，結果貼在這裡（只貼數字與字典 ID，不貼任何使用者的文字）。

| 日期 | 模型（effort） | 案例數 | 一道菜認對 | 字典沒有時回 null | 改動準確率 | 找全 | 憑空多出（檢查前→後） | distance 相同 | 花費 |
|------|----------------|--------|-----------|------------------|-----------|------|----------------------|---------------|------|
| 2026-12-10 第一輪 | Sonnet 5.5（low） | 30 | 95.5% | 75.0% | 85.7% | 85.7% | 14.3% → 14.3%（3 組） | 87.5% | US$0.068 |
| 2026-12-10 第一輪 | Haiku 5.5（low） | 30 | 95.5% | 75.0% | 67.4% | 82.9% | 34.1% → 32.6%（10 組） | 68.8% | US$0.004 |
| 2026-12-10 第二輪 | Sonnet 5.5（low） | 30 | 100% | 100% | 97.1% | 97.1% | 2.9% → 2.9%（1 組） | 87.5% | US$0.070 |
| 2026-12-10 第二輪 | Haiku 5.5（low） | 30 | 100% | 100% | 73.8% | 88.6% | 31.1% → 26.2%（7 組） | 81.3% | US$0.004 |
| 2026-12-11 2-41 後第一次 | Sonnet 5.5（low） | 30 | 100% | 100% | 94.4% | 97.1% | 8.1% → 5.6%（2 組） | 81.3% | US$0.065 |
| 2026-12-11 2-41 後第二次 | Sonnet 5.5（low） | 30 | 100% | 100% | 94.4% | 97.1% | 5.6% → 5.6%（2 組） | 87.5% | US$0.064 |
| 2026-12-11 2-42 後 | Sonnet 5.5（low） | 33 | 100% | 100% | 94.4% | 97.1% | 8.1% → 5.6%（2 組） | 81.3% | US$0.076 |

第二輪和第一輪之間改了兩件事：提示詞補上「改用廚具只標廚具」與「沒有來源時，只標作者明確說和平常或參考的不一樣的地方，不要漏掉」；評估集改了 3 個標註（follow-06 接受 replace、same-08 改 tweak、ancestor-03 換成字典確定沒有的菜）。

**結論**
- 維持 Sonnet 5.5（low）。Haiku 憑空多出改動的比例是 Sonnet 的九倍，沒有來源時（solo）尤其多，不符合 03「憑空多出的比例不能變高」的換模型規則。有新的 Haiku 版本時再比一次。
- Sonnet 一筆紀錄約 US$0.002。
- 2-41（菜名結尾比對、候選順序、提示詞加「主體通常在最後面」）之後跑兩次：一道菜維持 100%。兩次都多出同樣兩項：follow-06 多一項少米酒、ancestor-01 多一項 other，所以憑空多出從 2.9% 到 5.6%；distance 第一次 81.3%、第二次回到 87.5%，是每次跑的浮動。多出的都在原本就不穩的案例，先不調提示詞。
- 2-42（字典補充、起司蛋糕拆成四道）之後補了 3 組「結尾比對先對到、AI 再改」的案例（solo-08～10：免烤、巴斯克，以及保留起司蛋糕的對照組），全部認對。不穩的仍是 follow-03、follow-04（distance）、follow-06（多出少米酒）、ancestor-01（多出 other、漏掉冰糖換二砂），和 2-41 後兩次相同；distance 在 81.3%～87.5% 之間浮動，先不調提示詞。
- Sonnet 還有的差異：follow-03（來源沒寫做法）distance 給了值、標準答案是 null；follow-06（remix）多一項 other、distance 不同；ancestor-01 漏掉「冰糖用二砂代替」。都是單一案例，先不再調提示詞。


## 15 可見範圍的 RLS 與查詢速度（2-01，本機）

**怎麼寫**

- 判斷全部是 `private` schema 的 `SECURITY DEFINER` 函式（`set search_path = ''`），政策只呼叫它們：函式以擁有者身分讀 `friendships`、`blocks`、`cooks`、`versions`，不會再觸發這些表的政策，所以不會互相遞迴。
- 場地規則只在 `private.can_view_cook` 一個地方：作者本人；或已發佈、`friends`、沒刪除、沒變墓碑、沒和作者互相封鎖，而且看的人是作者的好友、場地主人的好友或場地主人本人。版本、照片、來源、差異、祖先、動態、Storage 都經它，所以封鎖與解除好友不用搬資料，下一次讀取就生效。
- 動態（`posts`）看不看得到不讀自己抄過來的欄位，而是回頭問本體（紀錄問 `can_view_cook`，想做讀 `wishes`）；抄過來的欄位只給動態查詢用索引。
- 二層內顯示名字：`private.identity_level`；朋友的朋友用兩人的好友清單取交集（`private.friend_ids`）。封鎖時好友關係會刪掉，所以共同好友不必另外排除封鎖。
- 動態跟著紀錄、版本、想做同步，用 `AFTER` 觸發器（和本體同一個交易）：發佈、改可見範圍、軟刪除、復原、墓碑、真正刪除、版本的場地或一道菜改了，都不必在每個函式裡記得更新。
- 測試方式：`supabase/tests/45_social_visibility.sql` 涵蓋 02 I 節例子表的每一列，加上場地主人、封鎖、解除好友、刪除、墓碑、草稿、只有自己、分享的想做、留言與反應、通知。把 `is_blocked` 故意改成永遠 `false` 時，封鎖相關的 10 條全部失敗，確認測試抓得到。

**速度**（本機假資料：500 人、平均 31 位好友、1,000 個版本、10,000 筆紀錄與動態，兩成的版本接著朋友做）

| 查詢 | 時間 | 說明 |
|------|------|------|
| 一筆紀錄（點查詢，經 RLS） | 0.2 ms | |
| 單次 `can_view_cook` | 0.15 ms | |
| 單次 `identity_level` | 0.3 ms | |
| 自己的照片牆 20 筆（經 RLS） | 0.3 ms | 要有 `cooks (user_id, published_at desc, id desc)` 的部分索引：可見範圍放寬後，依作者取不能再靠 RLS 先濾掉別人的 |
| 50 個人的公開身分，用 ID 陣列查 | 9 ms | 用子查詢 `in (select …)` 時規劃器會先逐列判斷全部的人（90 ms），所以族譜、留言要用 `= any(陣列)` |
| 動態：只靠 RLS，`posts` 依時間取 20 則 | 1,250 ms | 政策要逐列判斷全部 10,000 則，不能這樣寫 |
| 動態：先取好友清單再取，同時用 `can_view_post` 把關 | 69 ms | 判斷在排序前做，每一則候選都判斷一次 |
| 動態：先取好友清單，候選依時間排好（`materialized`），再逐筆判斷、取滿 20 則就停 | 3.6 ms | 2-04 `feed_page` 用這個寫法 |

**結論**：RLS 加判斷函式在 30 人規模綽綽有餘，500 人也夠快；唯一要注意的是動態不能交給 RLS 逐列判斷，`feed_page` 要先取好友清單、排好再判斷。用戶多了再考慮預先展開動態（04 ADR-16）。


## 16 邀請連結貼到 LINE 的預覽卡片（2-02，本機）

**做法**：`apps/web/index.html` 的靜態 `<meta>`：`og:title`、`og:description`、`og:site_name`、`og:type`、`og:image`（絕對網址，用正式站的 `icon-512.png`）、`og:locale`。LINE 的爬蟲不跑 JavaScript，只讀 HTML；`netlify.toml` 的 `/* → /index.html`（200）讓每個網址（含 `/invite/<token>`）都回這份 HTML，所以不用另外做函式。卡片內容固定，**不放邀請者的名字或 token**（爬蟲抓到的內容會被 LINE 快取，也可能被別人貼出去）。

| 項目 | 結果 |
|------|------|
| 本機開發伺服器：`/invite/<token>?openExternalBrowser=1` 回的 HTML 含 7 個 `og:`／`description` 標籤，用 `Line-Poker` 的 User-Agent 抓也一樣 | ✅ |
| `pnpm build` 之後 `dist/index.html` 有 `og:title` | ✅ |
| `og:image` 指到的正式站 `icon-512.png` 回 200 | ✅ |
| 網址帶 `?openExternalBrowser=1` 不影響前端路由（`/invite/:token` 只取路徑參數） | ✅ 本機開啟邀請頁正常 |
| LINE 貼上後預覽卡片的實際樣子（標題、說明、圖片有沒有出來、圖片裁切） | ⏳ **本機做不到**：LINE 的爬蟲連不到 `localhost`，要用真的 LINE 貼測試站（`staging.tsu-siann.today`）的邀請連結看。圖片是 512×512 的正方形圖示，如果 LINE 的預覽裁得不好看，再做一張 1200×630 的 `og:image` |
| 點開連結時 LINE 用手機瀏覽器開（`openExternalBrowser=1`）、Google 登入不被擋 | ⏳ 要用真的 LINE 測；iOS 與 Android 各測一次 |
| LINE 預覽的快取：同一條網址更新 OG 標籤後，舊預覽可能還在 | 每條邀請連結的 token 不同，所以不會互相影響；改卡片內容之後只有新連結會看到新的 |

**真機測試步驟**（要用測試站，連測試專案；測試站和正式站的 OG 標籤一樣）

| 步驟 | 做什麼 | 要看什麼 |
|------|--------|----------|
| 1 | 用測試站的管理員帳號，在後台「邀請」產生一條連結 | 連結結尾是 `?openExternalBrowser=1` |
| 2 | 在 iPhone 與 Android 的 LINE，把連結貼給自己（或一個測試群組） | 有預覽卡片、標題是「一起用『今仔日煮啥』」、有圖 |
| 3 | 點卡片 | 在 Safari／Chrome 開，不是在 LINE 內建的瀏覽器；畫面是「建立你的帳號」 |
| 4 | 按「用 Google 登入」，用一個還沒註冊的 Google 帳號 | 註冊完成、進新手引導、和邀請者成為好友（邀請者收到「加入了」的通知資料） |
| 5 | 同一條連結再用另一個 Google 帳號 | 登入後被擋在「這個 Google 帳號還沒有接受邀請」，24 小時後由每日維護刪掉那個帳號 |
| 6 | 已經有帳號的人點同一條連結（連結沒被用掉時） | 顯示「你們已經是好友了」，連結還能給別人用 |

**邀請碼兌換的做法**：資料庫只存 token 的雜湊，沒辦法把原本的 token 還給主畫面的 App。所以 `redeem_invite_code` 兌換成功時**換發一個新的 token**（雜湊換掉、舊連結同時失效、邀請碼用掉、期限不變），手機拿新的 token 接著用 Google 註冊。代價：iPhone 在 Safari 打開連結拿到邀請碼、從主畫面兌換之後，Safari 裡那條連結就不能用了（本來也只該有一個人用）。

## 17 時節卡的資料來源從雲端連不連得到（2026-12-22，測試專案）

**做法**：在測試專案（新加坡）部署一支暫時的 Edge Function，只用 GET 讀固定的公開網址，回報狀態碼與耗時，不寫資料；試完就從專案刪掉。正式專案在東京，同樣是國外的 IP，結果應該一樣，但沒有實測。

| 來源 | 結果 |
|------|------|
| 氣象署日曆資料（cwaopendata 的 S3） | ✅ 200，約 0.05 秒 |
| 人事行政總處（dgpa.gov.tw）、data.gov.tw 的資料集頁 | ✅ 200，1～2 秒 |
| 農糧署行情站（amis.afa.gov.tw 蔬菜、水果） | ❌ 40 秒逾時 |
| 農糧署產地產期（www.afa.gov.tw） | ❌ 40 秒逾時 |
| 漁業署行情站（efish.fa.gov.tw） | ❌ 40 秒逾時 |
| 農業部資料開放平臺（data.moa.gov.tw，首頁與 API） | ❌ 40 秒逾時 |

農業部底下的網站全部沒有回應（不是被拒絕，是封包被丟掉），從台灣的開發電腦則連得上（data.moa.gov.tw 除外）。判斷是擋國外的 IP。GitHub Actions 的機器也在國外，沒有實測，但很可能一樣被擋。

**這個月到目前的行情**（本機，2026-12-22）：行情站用「月」查詢、結束日期填昨天時，最後一列就是這個月到昨天為止的均價與交易量（例：甘藍初秋種的 115 年 12 月算到 21 號）；用「日」查詢也拿得到每天的數字。漁業署沒有試。
