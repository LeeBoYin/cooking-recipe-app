# 煮啥（今仔日煮啥？）

朋友之間一起把菜越做越好的地方：記下自己做的每一次，接著朋友的版本做出自己的版本；AI 只在背後整理。只做台灣人。可安裝到手機的 PWA，資料只存在雲端。

**目前狀態**（只寫階段與下一步；做完的段落在 18 打勾，不列在這裡）

- 階段一、階段二的程式都做完了，朋友試用中，可以分批邀請朋友。
- 接下來：08 第三節〈待補驗〉的測試站與真機確認，以及 18 第二節的「有空就順手做」。食材的照片（2-148）等每一樣都備齊才開工。
- 階段三照 18 第三節的門檻開工；刪除帳號（3-06c）在公開上線前要做完。
- 還沒談定的點子記在開發待辦（連結在 18 第一節），談定才搬進 18。

**去哪裡找**：每一段做了什麼看 `docs/18-implementation-plan.md` 的勾選與 git 歷史；還沒驗證的看 08〈待補驗〉。程式照功能分在 `apps/web/src/features/<功能>/`，資料存取層在 `apps/web/src/data/`，資料庫函式在 `supabase/migrations/`，權限測試在 `supabase/tests/`。正式資料庫每天在本機自動備份，並同步到 Google Drive（`scripts/backup-prod.sh`，見 04〈試用期的本機備份〉）。

## 溝通與文件

- 和使用者溝通、寫文件、寫介面文案，一律用**台灣繁體中文**，用台灣的說法（「食材」「影片」「設定」）。
- 文件只寫**最後定案的規格與目的**，不寫改版過程（「原本…後來改成…」、決策編號、日期）。過程留在 git 歷史。
- 文字要白話、句子短；名稱用使用者看得懂的說法，不用系統內部的名字。
- 實作和規格不一致時，先停下來問；確定之後**同時改程式和文件**，不讓兩邊分岔。

## 文件地圖（`docs/`）

| 要找 | 看 |
|------|-----|
| 產品原則、核心價值、說話的方式、品牌 | 01 |
| 功能規格 | 02 |
| AI 在背後做的事、模型、成本 | 03 |
| 架構決策（ADR） | 04 |
| 資料模型（欄位與理由） | 05 |
| 路線圖、已確定的決定 | 06 |
| 字典：一道菜、食材、手法、廚具 | 07 |
| 還沒定的事、待辦 | 08 |
| 使用者流程 | 09 |
| 新手引導 | 12 |
| 產品數據與事件 | 14 |
| 後端實作清單（資料表、權限、函式、建置順序） | 16 |
| 色彩、字型、版面、元件、各畫面的版面 | 17 |
| 實作計劃與所有待辦（每一段做什麼、順序、開工的門檻、用哪個模型） | 18 |
| 還沒定案的構想（定案後拆進對應的文件） | `proposals/` |
| 技術驗證的結果 | `spikes/README.md` |

## 技術組合

Vite＋React＋TypeScript 的 PWA（放在 Netlify）；Supabase（Postgres＋RLS、Auth、Storage、Realtime、Edge Functions、pg_cron）；AI 只在 `background-jobs` 的背景工作裡呼叫 Claude（每個任務的模型、effort、輸出上限在 `supabase/functions/_shared/ai-models.ts`）。專案結構見 04 ADR-11（pnpm monorepo：`apps/web`、`packages/core`、`dishes`、`ingredients`、`equipment`、`shared-types`、`supabase/`）。

## 開發慣例

**進行方式**
- 一個功能做成一條直線：資料表與 RLS → 權限的自動化測試 → 資料庫函式 → 前端資料存取層 → 畫面 → 端對端測試。
- 一個功能一個分支、一個 PR。照 `docs/18-implementation-plan.md` 的順序領下一段；做完把該段打勾；階段或下一步有變時才更新目前狀態。
- **分支與發布**：平常的開發都進 `develop`，累積一批再發布到正式站。
  - `develop` 暫存做好但還沒要發布的功能與修正；`main` 就是正式站的版本。
  - 新的分支從 `develop` 開，PR 的目標也是 `develop`（`gh pr create --base develop`；GitHub 預設會選 `main`，要自己改）。
  - **進 `develop` 要快**：PR 只跑型別檢查、單元測試、Deno 檢查、建置、啟動檔案大小與資料庫的權限測試（約 1.5 分鐘），通過就可以合併。本機只跑和改動有關的檢查（verify skill），不跑整套端對端測試。
  - 改到登入、可見範圍、資料存取層、很多頁共用的元件，或把大功能的功能分支併進 `develop` 時，在 PR 貼「完整測試」標籤，合併前加跑整套端對端與效能測試。
  - 合併進 `develop` 後會自動跑整套。開新分支前先看 `develop` 最新一次的 CI，紅的先修好，不要疊新功能上去。
  - 要發布時，由使用者決定，從 `develop` 開**一個** PR 進 `main`，用 merge commit 合併（不用 squash，兩個分支的歷史才接得起來）。合併後正式站與資料庫就會部署。
  - 需要分很多段、開很多個 session 的大功能：先從 `develop` 開一個**功能分支**，各段的 PR 合併回它，全部做完才開一個 PR 進 `develop`。沒做完的東西不進 `develop`，這樣 `develop` 隨時可以發布。
  - 測試資料庫跟著 `develop` 自動部署；測試站的前端要手動更新（`gh workflow run sync-staging.yml`）。
  - **發布要嚴**：`develop` 進 `main` 的 PR，下面每一項都做完才請使用者決定合併。做不到或使用者決定略過的，寫在 PR 說明裡。
    1. CI 全部通過：整套端對端測試、權限測試，以及 `release`（測試資料庫部署成功）。
    2. 看過 CI 的警告：重跑才過的測試要查出是測試不穩還是 App 真的偶爾會壞；效能超過預算要說明原因。
    3. 更新測試站，把這一批改到的流程在測試站走一遍；推播、Google 登入、iPhone 手感這類本機驗不到的，列給使用者用真機確認。Netlify 的 build 額度滿時測試站換不了新版，這一項略過並寫在 PR 說明（怎麼判斷額度滿見〈發布到正式版〉）。
    4. PR 說明列出這一批的功能、對現有資料的影響、還沒驗到的項目。

**資料庫**
- 資料庫與資料存取層一律 snake_case；TypeScript 型別用 `supabase gen types` 產生，不手寫重複的型別。
- 每張表都要有 RLS，並先寫權限測試。權限全部由 RLS 判斷，不靠前端隱藏。
- 要改好幾張表的動作寫成 RPC（`save_cook`、`publish_cook`…），一次全部成功或全部不做。
- 雲端的 `service_role` 對資料表沒有預設的讀寫權限（本機比較寬鬆）：Edge Function 要直接讀的表明確 `grant select`，寫入走 `SECURITY DEFINER` 函式；pgTAP 用「收回權限」模擬雲端（見 `spikes/README.md` 04）。
- 新增或改函式、表的權限後，`supabase/tests/97_permissions_catalog.sql` 會擋：App 要呼叫的 public 函式加進它的白名單，不給呼叫的 `revoke execute … from public, anon, authenticated`；函式一律 `set search_path = ''`；App 能直接改的欄位也列在那裡。
- 衍生欄位由資料庫函式計算，不信任手機送來的值。
- 新增或改讀取的函式時，留意成本會不會跟著好友數或歷史資料長大（比較重的查詢與優化的門檻見 16〈資料庫的複雜度與查詢效能〉）。
- ID 由手機產生（UUID v7）；`created_at`、`updated_at` 由資料庫設定。
- 列舉用 `text`＋`CHECK`，不用 Postgres 的 `ENUM`；`jsonb` 欄位用 `pg_jsonschema` 檢查格式，並帶 `schemaVersion`。
- 改了結構就跑 `pnpm db:schema`，和 migration 一起 commit；`supabase/schema.sql` 過期時 CI 會擋。
- 已經有朋友在試用，資料不能清掉重建：結構改動要和前一版 App 與現有資料相容（先加欄位、下一版才拿掉舊的；新欄位要有預設值或用 migration 回填）。真的需要動到現有資料時，先告訴使用者，並先在測試專案試跑。

**共用套件**（前端和 Edge Functions 都會用）
- 相對匯入一律寫 `.ts` 副檔名；前端 `tsconfig` 開 `allowImportingTsExtensions`。
- 只用標準的 JavaScript 與 TypeScript，不用 Node 或瀏覽器專屬的 API。
- Edge Runtime 相容 Deno 2.1，不要用更新版才有的 Deno 功能。

**介面與內容**
- 新增內頁時，頁面加進 `features/shell/innerPagesBundle.ts`、在 `features/shell/innerPages.tsx` 配一個骨架，`App.tsx` 從那裡匯入；不要在 `App.tsx` 直接匯入頁面，會讓啟動檔變大（見 04 ADR-09）。
- 分頁的清單（動態、通知、照片牆、抽屜裡的清單、後台）一律無限捲動：清單後面放 `ui/LoadMore.tsx`，捲到離底部 600px 時自動載入下一頁，不放「載入更多」按鈕；載入失敗才出現「再試一次」。
- 新增的清單頁（內容會因為別人或背景工作而變動）要能下拉重新整理：路由包 `ui/PullToRefresh.tsx` 的 `RefreshPage`，貼頂的列加 `ptr-pin`；表單與編輯頁不包。
- 畫面底部的切換列用 `ui/Tabs` 的 `floating`：再點一次目前那一段會捲回最上面、已經在最上面時重新整理（所以那一頁要包 `RefreshPage`），不另外寫；不能捲的全螢幕畫面（編輯照片）傳 `backToTopOnReselect={false}`。
- 底部抽屜一律用 `ui/Sheet`（選單、清單、選擇、多行輸入）；單一欄位的短輸入（取名、改名）用 `ui/InputDialog`，放在畫面上方、掛載時直接聚焦，不放進 Sheet（輸入框在鍵盤那一側，iPhone 會把整頁往上推）。刪除、丟棄、封鎖、離開前的確認用 `ui/ConfirmDialog`（畫面中間），不用 Sheet。不自己手刻底部抽屜或對話框。這些元件已經接好 Android 的返回；另外新增蓋住整個畫面的元件時用 `ui/useBackLayer.ts` 接上。
- 只做台灣繁體中文，不做語言切換：介面文字集中在 `apps/web/src/i18n/`：四個分頁（啟動時）用到的在 `zh-TW.ts`，只有內頁用到的在 `zh-TW.inner.ts`（放錯時建置會失敗並列出來；管理後台的在 `zh-TW.admin.ts`、隱私權政策內文的在 `zh-TW.privacy.ts`，打開那一頁才下載），不寫死在元件裡。字典與列舉的 ID 一律用英文代碼。
- 季節、節日、時令一律用台灣的日曆；只有時區跟著人走。
- 不顯示任何頻率、連續天數、完成率，也不寫催促的文案（產品原則「偶爾用也完整」）。「點進去有多少內容」的數量可以寫（邀請名額、想做清單的則數、每道菜做過幾次、草稿篇數）：只寫數字，不用分數、百分比、進度條。
- 不做離線；網路斷了只顯示提示。草稿不暫存在手機（存到雲端）；手機只暫存上次看過的幾種內容（動態第一頁、我的菜清單、想做頁的清單、自己的身分與設定、大頭貼路徑；白名單在 `features/shell/lastScreen.ts`），最多 24 小時，打開時先畫出來、同時一律重讀，換版本、登出、換帳號時清掉；要多存一種先討論，並同時改隱私權政策；沒傳完的照片暫存在手機；照片的簽名網址（兩天內有效，等於那張照片的鑰匙）連同到期時間記在手機（localStorage），重開 App 照片才不用整批重新下載，登出時清掉。

**照片**
- 手機端轉 WebP，三種尺寸（1600／1080／400px；草稿期間最大的那張是 3200px，發佈時才縮成 1600px）。瀏覽器不能輸出 WebP（iPhone 的 Safari）時用 `@jsquash/webp`，打開發紀錄頁時先預載。
- 轉檔前先讀出拍攝時間；重新編碼會拿掉 EXIF（含 GPS）。
- 一筆紀錄 1–10 張，用手機系統的照片選擇器；第一張就是代表照，一筆紀錄的照片共用一個比例（直 4:5、方 1:1、橫 4:3，`cooks.photo_ratio`；沒選過的舊紀錄是空的，維持原樣），大頭貼裁成正方形；草稿只存比例與編輯的參數（`photos.edit`），發佈時才套用，輸出成新的照片 ID，不覆寫舊檔（快取一年）。照片檔先傳到 Storage，資料列一律經 `save_cook`（草稿）與 `update_cook`（發佈後編輯）的 `p_photos` 建立與排序；草稿自動存，發佈後的編輯按「儲存」才一次存好。

**AI**
- 介面上沒有 AI 說話的地方；AI 只在背後整理與連結（認出一道菜、整理差異、比較版本）。動態的排序與通知的時機用程式的規則，不叫 Claude。
- 前端不直接呼叫 Claude，使用者不等 AI；每個任務的模型、effort、輸出上限寫在後端設定檔（見 03〈模型選擇〉）。
- AI 只讀菜名、文字與祖先的標題，不看照片；輸出由程式再檢查一次（ID 要在候選裡、改動要在文字裡找得到根據，見 03〈程式再檢查一次〉）。

**隱私**
- 可見範圍全部在資料庫判斷（場地、族譜裡的名字與匿名節點、封鎖），見 04 ADR-16 與 02 I 節。
- 管理後台只看統計與帳號資料，不能讀使用者的私人內容。
- 產品事件只記操作、不記內容，用分析 ID，不存使用者 ID。

## 環境與安全

- Supabase 正式專案 `jgenmhtionnxpbtlcagw`（東京）、測試專案 `usnsgpcutztcmnjbqopg`（新加坡）；免費方案。
- 正式網站 https://tsu-siann.today（Netlify，從 `main` 自動部署；舊網址 tsu-siann.netlify.app 會導向它；只有改到前端才 build，PR 不建部署預覽）。要給別人的網址（邀請、好友連結、分享）用 `VITE_PUBLIC_ORIGIN`（`netlify.toml` 依部署情境設定：正式台 tsu-siann.today，測試站與部署預覽 staging.tsu-siann.today），不用 `window.location.origin`；只有 Google 登入的 `redirectTo` 用當下的網址。
- 測試站 https://staging.tsu-siann.today：Netlify 部署 `staging` 分支，連測試專案、資料和正式台分開，用來建假資料；`staging` 由 `.github/workflows/sync-staging.yml` 對齊 `develop`（只手動執行，省建置時間），不要直接推東西進去。
- 實驗和測試的 SQL 只在**測試專案**或本機跑；正式專案只透過 CI 部署。
- 金鑰不進儲存庫：資料庫密碼、Anthropic 金鑰、VAPID 私密金鑰、推播訂閱資料都不 commit，也不貼進對話。
- 本機開發用 Supabase CLI＋OrbStack（Docker）。若找不到 `docker` 指令，先把 `~/.orbstack/bin` 加進 `PATH`。

## 發布到正式版（`/release`）

把 `develop` 發布到正式站（`main`）。使用者打 `/release` 或要求發布時照這裡做。合併與正式上傳都要使用者在對話裡確認。

Netlify team 是舊版 Free，每月 300 build 分鐘，和 Everygram 共用。用完之後網站照常上線，但不能再 build，下個週期才重置。在本機 build 再上傳（`netlify deploy --build`）不用 build 分鐘。

網站名稱是 `tsu-siann`。沒登入 Netlify CLI、或沒有這個網站的權限，就停下來告訴使用者；不要叫任何人把 token 貼進對話。`netlify status` 會印出帳號 email，不要原樣貼出來。

### 查 Netlify 的狀態（唯讀）

```sh
netlify api listSites --data '{"filter":"all"}'                    # 找 name 是 tsu-siann 的那筆，記下 id、account_id、published_deploy
netlify api getAccountBuildStatus --data '{"account_id":"…"}'      # minutes.current、included_minutes_with_packs、period_end_date
netlify api listSiteDeploys --data '{"site_id":"…","per_page":20}' # 用 commit_ref 找這次的部署：state、error_message
```

線上版本的 commit：`published_deploy.commit_ref`；本機上傳的部署沒有這一欄，看它的 `title`（`release <commit>`）。

### 流程

1. **開發布的 PR**：照上面〈發布要嚴〉做完檢查，開 `develop` → `main` 的 PR。PR 標題、說明和 merge 訊息都不能帶 `[skip netlify]`，否則 Netlify 會跳過正式站的 build。
2. **合併前列出會上線的內容，等使用者確認**：功能、資料庫 migration、字典、Supabase Edge Functions、Netlify edge functions、前端有沒有改、build 額度還剩多少。
3. **合併**（merge commit，不 squash），等 Netlify 自動部署。
   - 前端有沒有改：`CACHED_COMMIT_REF=<線上版本的 commit> COMMIT_REF=<合併後的 commit> sh scripts/netlify-ignore.sh`。顯示「跳過」就不會 build，屬於正常，不用上傳。
   - 資料庫：這次合併有改到 `.github/workflows/deploy-db.yml` 的 `paths` 時，要等 `main` 上的「Deploy database」成功（`gh run list --workflow deploy-db.yml --commit <commit>`）。沒改到就不會有這個流程。
4. **自動部署成功**：做〈檢查正式站〉，回報完成。
5. **只有確認是 build 額度滿，才改走本機上傳**。三項都成立才算：
   - `minutes.current` 已經到 `included_minutes_with_packs`。
   - 這個 commit 沒有成功、排隊中或進行中的部署。
   - 這個 commit 如果有失敗的部署，`error_message` 說的是額度。

   其他情況（build 失敗、還在跑、原因不明）一律停下來告訴使用者。
6. **本機上傳**（資料庫有要部署的話，先等它成功）：
   1. 開一個乾淨的 `origin/main` worktree，放在儲存庫外面的暫存資料夾。不複製任何 `.env`；shell 裡也不能有 `VITE_` 開頭的變數。
   2. 在 worktree 裡安裝並做草稿部署。`--filter` 不能省，不然會停在「要選哪個套件」的選單。
      ```sh
      pnpm install --frozen-lockfile
      netlify deploy --build --context production --skip-functions-cache --site tsu-siann --filter @zhusha/web --message "release <commit>"
      ```
   3. 檢查草稿。草稿的前端連的是**正式資料庫**，只看不寫：不登入、不送出任何表單。
      - `apps/web/dist` 裡的 Supabase 網址只有正式專案 `jgenmhtionnxpbtlcagw`，對外網址只有 `https://tsu-siann.today`，沒有測試專案、測試站或 `127.0.0.1`。
      - 草稿網址的 `/`、`/invite/<22 個字的假 token>`、`/s/<22 個字的假 token>` 都回 200；`/s/…` 的回應有 `cache-control: private, no-store`（代表 edge function 有執行）。
      - 草稿上的 edge functions 連的是**測試專案**（Netlify 把草稿當成 `deploy-preview`），真實的邀請、分享連結在草稿上看不到預覽，屬於正常。
   4. 把草稿網址和檢查結果給使用者，**再確認一次**。同意後在同一個 worktree 用同樣的指令加 `--prod`。
   5. 做〈檢查正式站〉。
7. **收尾**：刪掉暫時的 worktree（`git worktree remove --force`），回報走的是自動部署、本機上傳，還是不需要部署前端。

### 檢查正式站

- https://tsu-siann.today 的 `/`、`/invite/<假 token>`、`/s/<假 token>` 都回 200。
- 首頁載入的 `assets/index-*.js` 是這次的版本（本機上傳時，和 `apps/web/dist` 裡的檔名相同），檔案裡的 Supabase 網址是正式專案。
- edge functions 連的是正式專案：打完假 token 後查正式專案的 function log（`function_edge_logs`），要看到 `accept-invite` 和 `share` 的請求。log 會晚一下才出現。

## 常用指令

需要 Node 24、pnpm、Supabase CLI、Deno；本機資料庫要先開 OrbStack。

| 做什麼 | 指令 |
|-------|------|
| 開發伺服器（http://localhost:5173） | `pnpm dev`；先把 `apps/web/.env.example` 複製成 `.env.local` |
| 共用套件能不能在 Deno 跑 | `pnpm check:deno` |
| Edge Functions 的型別檢查與測試（Deno） | `pnpm check:functions` |
| 試色頁（比較濾鏡的參數，照片讀主要工作目錄的 `.local/filter-photos-jpg/`，沒有就讀 `.local/filter-photos/`；正式建置不含） | `pnpm --filter @zhusha/web exec vite --port 5174 --strictPort`，開 `/dev/filters.html` |
| 啟動時下載的檔案大小有沒有超過上限（先帶著 Supabase 的設定 build，沒帶會直接失敗） | `pnpm check:size` |
| 端對端測試（Playwright，只對本機 Supabase；要先 `pnpm db:start`，第一次要 `pnpm --filter @zhusha/web exec playwright install chromium`） | `pnpm e2e`；測試放在 `apps/web/e2e/` |
| 效能測試（CPU 降速、模擬手機網路，量開 App 與換頁；只報告不擋，CI 的 Summary 頁看結果） | `pnpm e2e:perf`；預算在 `apps/web/e2e/perf-budget.json`，只照 CI 的數字調（見 14 第三節 3） |
| 本機資料庫：啟動／停止／重建 | `pnpm db:start`、`pnpm db:stop`、`pnpm db:reset`（重建時匯入字典，並套用 `supabase/seed.sql` 建一個本機開發帳號） |
| 本機的 Edge Functions（抓連結、邀請、後台、產品事件要用；沒開時回 503） | `supabase functions serve` |
| 改了字典檔後重新匯入本機 | `pnpm db:dict` 產生 SQL，再 `pnpm db:reset` |
| 本機的假資料（阿美、阿傑兩個好友和 12 筆料理紀錄，可以重跑；要 `cwebp`） | `pnpm db:fake` |
| 資料庫的權限測試（pgTAP） | `pnpm db:test`；測試放在 `supabase/tests/` |
| 從本機資料庫產生型別 | `pnpm gen:types`（產生 `packages/shared-types/src/database.ts`，不要手改） |
| 更新資料庫的結構快照 | `pnpm db:schema`（產生 `supabase/schema.sql`，不要手改；本機套著別的分支的 migration 時看 16〈結構快照〉） |
| 菜名考題（程式的菜名比對認對幾題，不叫 AI；改了字典要先重新匯入本機） | `pnpm eval:dishes --list`；考題與門檻在 `evals/dish-titles/` |
| 每月檢討字典的考題（真的叫 Claude，金鑰只放在這一次的環境變數） | `pnpm eval:dish-review`；考題與及格標準在 `evals/dish-review/` |
| 檢查一道菜的字典（數量、別名衝突、近親、要你決定的清單） | `pnpm check:dishes` |

**部署**：前端由 Netlify 從 git 自動部署（`netlify.toml`；只有改到前端才 build，見 `scripts/netlify-ignore.sh`；PR 不建部署預覽）；每個 PR 由 GitHub Actions 跑型別檢查、測試、Deno 檢查、建置與啟動檔案大小，資料庫的權限測試與型別是否過期；端對端與效能測試在合併進 `develop` 之後、發布的 PR，以及貼了「完整測試」標籤的 PR 跑（`.github/workflows/ci.yml`）。資料庫由 `.github/workflows/deploy-db.yml` 部署：PR 改到資料庫或字典時對測試專案試跑，合併到 `develop` 後部署測試專案，合併到 `main` 後部署正式專案（`develop` 最近一次的測試部署沒有成功就擋下來）；每次先套用 migration，再整批匯入字典。Edge Functions 跟著資料庫一起部署（`supabase/functions/`，儲存庫沒有的函式會從專案刪掉）；每週喚醒與孤兒照片檔掃描由 `.github/workflows/weekly.yml` 執行。
