# 今仔日煮啥（煮啥）

朋友之間的料理社群，加上一位懂你的靈感大廚。可安裝到手機的 PWA，資料只存在雲端。

目前狀態：規格完成。M0（靈感與食譜、口味地圖、新手引導、單位換算、純文字分享、字典 300 筆、地區資料）與 M1a（邀請制註冊與管理後台、方案與 AI 用量保護、食材正規化、首頁的大廚點子與展開做法、和大廚聊聊、收藏大廚的點子、口味檔案與點子回饋、產品事件 `track`、AI 不能用時的畫面）的功能都做完了；M1b 的功能都做完了（技巧等級、食譜版本、從網址匯入、用說的 ①②、發佈後整理與大廚的一句話、推薦考慮廚具、舒肥預設組合表〔美國肉類，FSIS Table 2；禽肉待補，雞、鴨、火雞的舒肥全部擋下〕、靈感彩蛋），**待驗收**：還要使用者在本機用真的 Claude 跑的評估有首頁點子、展開做法（M1b-07 修完要重跑）、發佈後整理與一句話、靈感彩蛋（見 08，金鑰只放在指令的環境變數）。**真的 Claude 評估與大廚的表現優化延後**，先做 M2 社群；M2 分三波：第一波共用廚房（邀請家人、成員、即時更新、通知中心），第二波好友與互動（好友、動態、反應與留言、收藏朋友的食譜、推播），第三波延伸（多個廚房、家人檔案、家庭食譜本、公開分享頁等），見 18 第七節。M2-01（家人的資料表與權限）做完了，下一段是 M2-02。**M1c（食材管理更簡單：快用完了、篩選、新增頁只留一個輸入框、用說的管理食材、購物清單）的功能都做完了**（首頁的到期小卡除外，首頁還沒有這張卡），**待驗收**：用說的管理食材的真的 Claude 評估跑過了、人工打分還沒做（見 `spikes/README.md` 12）。**M1d（和大廚一起寫食譜：整理完一次問一個容易忘的地方、直接套用可以復原、改過的地方只標小圓點、大廚的對話元件共用）**，見 18 第六節；M1d-0（補齊大廚的對話元件）、M1d-1（改過的地方的小圓點與原本內容）、M1d-2（`core` 的 `recipeGaps` 與追問篩選）、M1d-3（後端：`recipe_chat` 任務、口述整理加份量與追問、拿掉 `edit_by_voice`、`recipe.chat_*` 事件）、M1d-4（「和大廚一起寫」面板）做完，**M1d 的功能都做完了，待驗收**：和大廚一起寫與口述整理的真的 Claude 評估跑過了（人工打分還沒做），面板還沒在 iPhone 實機確認。**M1d-5～8（介面細修，見 18 第六節）** 都做完了（M1d-8：購物清單在清單上直接新增、改、刪、拖曳排序、分享）；新增食材頁與購物清單的鍵盤、拖曳、分享還沒在 iPhone 實機確認。**M1d-9（食材一次選好幾樣批次處理、快用完了不再自動加進購物清單、廚具拿掉編輯模式）做完了**；用說的管理食材的真的 Claude 評估要重跑，選取模式還沒在 iPhone 實機確認。**M1d-10（快用完了順便加到購物清單，個人選項、預設關）做完了**；打開時用說的整理卡那一段還沒用真的 Claude 走過，開關與提示還沒在 iPhone 實機確認。**M1d-11（食材排序：要注意的排前面，編輯完回清單時那張卡片閃一下）做完了**，還沒在 iPhone 實機確認。還沒驗證與沒做的事都記在 08〈M1a 收尾後還沒做的事〉**：真的 Claude 評估、Google 登入設定、背景食材正規化的測試站驗證、iPhone 實機確認等。端對端測試、效能與無障礙檢查延後到 M2 正式邀請前（見 08 專案建置）。收藏（`bookmarks`）目前只有大廚的點子，朋友的食譜 M2 才有；「預設和邀請者成為好友」隨 M2 的好友關係。

## 溝通與文件

- 和使用者溝通、寫文件、寫介面文案，一律用**台灣繁體中文**，用台灣的說法（「食材」「影片」「設定」）。
- 文件只寫**最後定案的規格與目的**，不寫改版過程（「原本…後來改成…」、決策編號、日期）。過程留在 git 歷史。
- 文字要白話、句子短；名稱用使用者看得懂的說法，不用系統內部的名字。
- 實作和規格不一致時，先停下來問；確定之後**同時改程式和文件**，不讓兩邊分岔。

## 文件地圖（`docs/`）

| 要找 | 看 |
|------|-----|
| 產品原則、大廚的語氣 | 01 |
| 功能規格 | 02 |
| AI 任務、模型、成本 | 03 |
| 架構決策（ADR） | 04 |
| 資料模型（欄位與理由） | 05 |
| 路線圖、已確定的決定 | 06 |
| 廚具、手法、安全規則 | 07 |
| 還沒定的事、待辦 | 08 |
| 使用者流程 | 09 |
| 新手引導、口味地圖 | 12、13 |
| 產品數據與事件 | 14 |
| 地區與語系 | 15 |
| 後端實作清單（資料表、權限、函式、建置順序） | 16 |
| 色彩、字型、版面、元件、大廚的動畫 | 17 |
| 實作計劃（每一段做什麼、順序、用哪個模型） | 18 |
| 技術驗證的結果 | `spikes/README.md` |

## 技術組合

Vite＋React＋TypeScript 的 PWA（放在 Netlify）；Supabase（Postgres＋RLS、Auth、Storage、Realtime、Edge Functions、pg_cron）；AI 只透過 `ai` Edge Function 呼叫 Claude（每個任務的模型、effort、輸出上限在 `supabase/functions/_shared/ai-models.ts`）。專案結構見 04 ADR-11（pnpm monorepo：`apps/web`、`packages/core`、`ingredients`、`equipment`、`taste`、`shared-types`、`supabase/`）。

## 開發慣例

**進行方式**
- 一個功能做成一條直線：資料表與 RLS → 權限的自動化測試 → 資料庫函式 → 前端資料存取層 → 畫面 → 端對端測試。
- 一個功能一個分支、一個 PR。照 `docs/18-implementation-plan.md` 的順序領下一段；做完把該段打勾、更新目前狀態。

**資料庫**
- 資料庫與資料存取層一律 snake_case；TypeScript 型別用 `supabase gen types` 產生，不手寫重複的型別。
- 每張表都要有 RLS，並先寫權限測試。權限全部由 RLS 判斷，不靠前端隱藏。
- 要改好幾張表的動作寫成 RPC（`save_recipe`、`publish_recipe`…），一次全部成功或全部不做。
- 雲端的 `service_role` 對資料表沒有預設的讀寫權限（本機比較寬鬆）：Edge Function 要直接讀的表明確 `grant select`，寫入走 `SECURITY DEFINER` 函式；pgTAP 用「收回權限」模擬雲端（見 `spikes/README.md` 04）。
- 衍生欄位由資料庫函式計算，不信任手機送來的值。
- ID 由手機產生（UUID v7）；`created_at`、`updated_at` 由資料庫設定。
- 列舉用 `text`＋`CHECK`，不用 Postgres 的 `ENUM`；`jsonb` 欄位用 `pg_jsonschema` 檢查格式，並帶 `schemaVersion`。
- M2 完成、正式邀請朋友之前，只有兩三位測試者，App 的資料可以整個清掉重建：結構改動不用和前一版 App 相容、不支援舊資料，不用的欄位直接拿掉。架構改動需要清掉現有資料時，先告訴使用者。正式邀請之後，改成先加欄位、下一版才拿掉舊的。

**共用套件**（前端和 Edge Functions 都會用）
- 相對匯入一律寫 `.ts` 副檔名；前端 `tsconfig` 開 `allowImportingTsExtensions`。
- 只用標準的 JavaScript 與 TypeScript，不用 Node 或瀏覽器專屬的 API。
- Edge Runtime 相容 Deno 2.1，不要用更新版才有的 Deno 功能。

**介面與內容**
- 不寫死中文字串：介面文字放語系檔，用 ICU MessageFormat（FormatJS）。字典與列舉的 ID 一律用英文代碼。
- 數值存「原始值＋原始單位」，顯示時才換算（`core` 的單位模組）。
- 不顯示任何頻率、次數、連續天數，也不寫催促的文案（產品原則「偶爾用也完整」）。
- 不做離線；網路斷了只顯示提示。M0 不暫存文字；沒傳完的照片暫存在手機。

**照片**
- 手機端轉 WebP，三種尺寸（1600／1080／400px）。瀏覽器不能輸出 WebP（iPhone 的 Safari）時用 `@jsquash/webp`，打開編輯頁時先預載。
- 轉檔前先讀出拍攝時間；重新編碼會拿掉 EXIF（含 GPS）。
- 食譜上方最多 5 張、步驟最多 10 步且每步 1 張；第一張就是封面，不裁切。食譜與步驟的照片檔先傳到 Storage，資料列一律經 `save_recipe` 的 `p_photos` 建立；草稿自動存，已發佈的按「儲存」才更新（連照片）。

**AI**
- 前端不直接呼叫 Claude；每個任務的模型、effort、輸出上限寫在後端設定檔（見 03〈模型選擇〉）。
- 過敏原與安全規則由程式再檢查一次，不只靠 AI。安全標準（中心溫度表、舒肥表）只用在 AI 推薦，不影響其他功能。

**隱私**
- 管理後台只看統計與帳號資料，不能讀使用者的私人內容。
- 產品事件只記操作、不記內容，用分析 ID，不存使用者 ID。

## 環境與安全

- Supabase 正式專案 `dvlfioarakgddstcwfiu`、測試專案 `usnsgpcutztcmnjbqopg`（東京、免費方案）。
- 正式網站 https://tsu-siann.today（Netlify，從 `main` 自動部署；舊網址 tsu-siann.netlify.app 會導向它；預覽網址連測試專案）。
- 測試站 https://staging.tsu-siann.today：Netlify 部署 `staging` 分支，連測試專案、資料和正式台分開，用來建假資料；`staging` 由 `.github/workflows/sync-staging.yml` 隨 `main` 對齊，不要直接推東西進去。
- 實驗和測試的 SQL 只在**測試專案**或本機跑；正式專案只透過 CI 部署。
- 金鑰不進儲存庫：資料庫密碼、Anthropic 金鑰、VAPID 私密金鑰、推播訂閱資料都不 commit，也不貼進對話。
- 本機開發用 Supabase CLI＋OrbStack（Docker）。若找不到 `docker` 指令，先把 `~/.orbstack/bin` 加進 `PATH`。

## 常用指令

需要 Node 24、pnpm、Supabase CLI、Deno；本機資料庫要先開 OrbStack。

| 做什麼 | 指令 |
|-------|------|
| 安裝 | `pnpm install` |
| 開發伺服器（http://localhost:5173） | `pnpm dev`；先把 `apps/web/.env.example` 複製成 `.env.local` |
| 型別檢查 | `pnpm typecheck` |
| 單元測試 | `pnpm test` |
| 共用套件能不能在 Deno 跑 | `pnpm check:deno` |
| Edge Functions 的型別檢查與測試（Deno） | `pnpm check:functions` |
| 建置 | `pnpm build` |
| 本機資料庫：啟動／停止／重建 | `pnpm db:start`、`pnpm db:stop`、`pnpm db:reset`（重建時匯入字典，並套用 `supabase/seed.sql` 建一個本機開發帳號） |
| 改了字典檔後重新匯入本機 | `pnpm db:dict` 產生 SQL，再 `pnpm db:reset` |
| 資料庫的權限測試（pgTAP） | `pnpm db:test`；測試放在 `supabase/tests/` |
| 改了大廚的造型後重產啟動畫面與 App icon／檢查啟動畫面有沒有跟上 | `pnpm chef:assets`／`pnpm check:chef` |
| 從本機資料庫產生型別 | `pnpm gen:types`（產生 `packages/shared-types/src/database.ts`，不要手改） |

**部署**：前端由 Netlify 從 git 自動部署（`netlify.toml`）；每個 PR 由 GitHub Actions 跑型別檢查、測試、Deno 檢查、建置，以及資料庫的權限測試與型別是否過期（`.github/workflows/ci.yml`）。資料庫由 `.github/workflows/deploy-db.yml` 部署：PR 改到資料庫或字典時對測試專案試跑，合併到 `main` 後先部署測試專案、成功才部署正式專案；每次先套用 migration，再整批匯入字典。Edge Functions 跟著資料庫一起部署（`supabase/functions/`）；每週喚醒與孤兒照片檔掃描由 `.github/workflows/weekly.yml` 執行。
