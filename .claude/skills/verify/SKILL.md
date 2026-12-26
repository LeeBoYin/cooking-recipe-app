---
name: verify
description: 驗證「煮啥」的改動真的能用：依改到的範圍挑檢查，再到手機尺寸的畫面實際走一遍。改完程式、準備 commit 或開 PR、或使用者說「驗證」「確認能不能用」時使用。
---

# 驗證煮啥的改動

型別檢查和單元測試通過，不代表功能能用。改到使用者看得到的東西，一定要在畫面上走一遍才算驗過。

## 不能做的事

- 只對**本機** Supabase 驗證。不連正式專案，也不對它跑 SQL。
- `pnpm db:reset` 會清掉本機資料庫的全部資料，而且所有 worktree 共用同一個本機資料庫。跑之前先問使用者。
- 不為了讓測試通過去放寬測試、門檻或 `evals/dish-titles/baseline.json`。
- 不印出 `.env.local` 的金鑰。

## 本機跑多少

進 `develop` 要快：本機只跑和這次改動有關的，其他交給 CI。整套端對端測試在合併進 `develop` 之後和發布前跑。

- 同一個檢查通過後，沒有再改到相關的程式就不重跑。
- 測試失敗時，修的過程只重跑失敗的那幾個。
- 把 `develop` 併進來解衝突之後，只重驗衝突碰到的地方；沒有衝突就交給 CI。
- 不相干的檢查可以同時跑（例如型別檢查和單元測試）。
- 發布的 PR（`develop` 進 `main`）不適用這一節，照 `CLAUDE.md`〈分支與發布〉的「發布要嚴」做完每一項。

## 1. 看改了什麼

用 `git status --short` 和 `git diff --stat` 列出改動，對照下表。改到幾列就跑幾列。

| 改到 | 要跑 |
|---|---|
| 只有文件 | 不用跑，確認內容和程式一致 |
| `apps/web/src/` | `pnpm typecheck`、`pnpm test`、相關的端對端測試、第 3 步 |
| 匯入方式、相依套件、新的內頁 | 加跑 `pnpm build`、`pnpm check:size`（build 要帶 Supabase 設定，不然量到的大小不對） |
| `packages/` | `pnpm typecheck`、`pnpm test`、`pnpm check:deno`、`pnpm check:functions` |
| `supabase/functions/`、`netlify/`、`evals/` | `pnpm check:functions` |
| `supabase/migrations/` | 相關的權限測試加上總檢查（`supabase test db supabase/tests/00_helpers.sql supabase/tests/<相關的>.sql supabase/tests/97_permissions_catalog.sql`，整套由 CI 跑）、`pnpm db:schema`、`pnpm gen:types`（後兩個產生的差異要一起 commit），再加相關的端對端測試 |
| `packages/dishes/data/` 的字典 | `pnpm check:dishes`；用 `pnpm db:dict && supabase db query --file supabase/seeds/dictionaries.sql` 重新匯入本機（更新字典並重新比對菜名，不清掉紀錄），再跑 `pnpm eval:dishes` |

新的 migration 要先套用到本機才測得到：用 `supabase migration up`，它保留現有資料。套不上去（例如本機套著別的分支的 migration）就停下來告訴使用者，不要自己 reset。只更新結構快照時，可以照 `docs/16-backend-implementation.md`〈結構快照〉另起暫時的資料庫。

`pnpm eval:organize`、`pnpm eval:dish-review`、`pnpm eval:seasonal-links` 會真的呼叫 Claude、要花錢，使用者要求才跑。

## 2. 端對端測試

需要 OrbStack 開著。找不到 `docker` 時，把 `~/.orbstack/bin` 加進 `PATH`。

```bash
supabase status                 # 沒開就 pnpm db:start
pnpm e2e cook.e2e.ts            # 只跑相關的檔案，可以列好幾個
```

- 本機不跑整套。改到登入、可見範圍、資料存取層或很多頁共用的元件時，本機跑最相關的幾個檔案，並在 PR 貼「完整測試」標籤，讓 CI 在合併前跑整套：`gh api repos/{owner}/{repo}/issues/<PR 編號>/labels -f "labels[]=完整測試"`。
- 測試在 `apps/web/e2e/`，檔名就是功能。它會自己建置、自己建帳號，不清資料庫。
- 失敗時先看 `apps/web/test-results/` 的 trace，分清楚是改壞了、測試過時，還是環境沒開。單獨重跑會過的，要說它不穩定，不要當成通過。
- 新功能或修 bug，沒有測試涵蓋就補一個。修 bug 的測試要先確認在修正前會失敗。

## 3. 在畫面上走一遍

小改動（文案、樣式、單一元件的修正）：打開改到的那個畫面，看一次、截一張圖就好。新功能或改到流程，才照下面從頭走到尾。

1. 確認 `apps/web/.env.local` 的 `VITE_SUPABASE_URL` 是 `127.0.0.1` 或 `localhost`。不是就停下來問。
2. 啟動 `.claude/launch.json` 的 `web`，或跑 `pnpm dev --port 5173 --strictPort`（中間不要加 `--`，加了參數傳不到 Vite，會改用別的連接埠）。連接埠被占用時，先確認那是不是這個 worktree 的伺服器；別的 worktree 的畫面不能拿來驗證。
3. 用 email＋密碼登入，帳號寫在 `supabase/seed.sql` 開頭。Google 登入在本機不能自動化。
4. 要有朋友和紀錄才看得出來的功能，先跑 `pnpm db:fake`（可以重跑）。
5. 抓連結、邀請、後台、產品事件要另外開 `supabase functions serve`，沒開會回 503，不是程式壞掉。
6. 視窗用手機尺寸（寬約 390px），把改到的流程從頭走到尾並截圖。

除了正常流程，只挑這次改動可能弄壞的看，端對端測試已經走過的不用再手動走：

- 沒有資料、只有一筆、很多筆（捲到底會載入下一頁）
- 很長的菜名和名字
- 載入失敗、送出時連按兩次
- 返回鍵、重新整理後狀態還在不在
- 另一個帳號看得到與看不到的內容（好友、不是好友、封鎖）
- Console 有沒有新的錯誤

畫面再對照 `CLAUDE.md`〈介面與內容〉和 `docs/17-visual-design.md`：文案是台灣繁體中文、放在 `zh-TW.ts`，沒有催促、頻率或完成率。

## 4. 本機驗不到的

推播、Google 登入、LINE 裡的瀏覽器、分享預覽、Android 與 iPhone 的手感，要在測試站或真機確認。把「項目」和「怎麼驗」加進 `docs/08-open-items.md`〈待補驗〉，並告訴使用者。不要說成已經驗過。

## 5. 回報

用台灣繁體中文，簡短寫：

- **結論**：可以用／有問題／只驗了一部分
- **跑了什麼**：指令和結果（通過幾項、失敗幾項）
- **畫面上走過什麼**：流程和截圖
- **沒驗到的**：原因，以及要誰在哪裡驗

發現問題就修好，從失敗的那一步重驗。只有實際跑過的才能寫通過。
