# 14 產品成效與使用數據

**用途**：定義怎麼知道產品有沒有效、要記錄哪些使用行為、在哪裡看，作為之後優化介面與改良功能的依據。

---

## 一、原則

| 原則 | 做法 |
|------|------|
| **跟著產品願景量** | 這個產品是「朋友之間一起把菜越做越好」，而且「偶爾用也完整」。看的是**菜有沒有在朋友之間傳下去**，不是每日活躍、連續天數 |
| **早期看次數，不看比例** | 人少的時候百分比沒有意義（3 個人裡 1 個就是 33%）。正式邀請前與剛邀請時用次數門檻；人數變多之後才改看比例 |
| **記操作，不記內容** | 只記「做了什麼操作」（例如發佈了一筆紀錄、有幾張照片），**不記任何內容**：菜名、文字、照片、網址、留言都不記，也不記紀錄或一道菜的 ID |
| **只在自己的資料庫** | 不用第三方分析工具；事件存在 Supabase，不送到其他服務 |
| **只看匯總，不看個人** | 後台只顯示匯總數字；少於 5 人的分組不顯示；沒有「某個人做了什麼」的查詢（延續「看得到營運，看不到別人的生活」） |
| **使用者可以不參與** | 公開上線後，設定裡有「參與使用統計」，關掉後不記錄事件，也不納入任何產品數據。朋友試用期間人很少，每一筆都要看，所以不放開關，邀請時口頭說明記錄的範圍；`analytics_opt_out` 與後端的判斷保留 |
| **小樣本先看質性** | 數字用來看趨勢、找問題，原因靠訪談與回饋確認 |

---

## 二、要看的指標

### 各階段的驗收門檻

和 [06 分階段計畫](06-roadmap.md#分階段計畫)的驗收一致，全部是次數，在沒有人催的情況下發生：

| 什麼時候 | 門檻 | 怎麼算 |
|---|---|---|
| 階段一（正式邀請前，兩三位測試者） | 四週內，**每位測試者**都主動記過同一道菜的第二次 | 資料表：同一個版本（或同一組版本）有第二筆發佈的紀錄。測試者人數少於 5 人，這個數字只在你自己看資料庫時用，後台照樣不顯示 |
| 階段二 | 朋友之間有人分享想做、有人接著做 | 資料表：分享出去的想做、`continue` 來源的筆數 |
| 階段三前半開工（L1） | 在用的人（最近四週發過紀錄）15 人以上；連續四週每週至少 10 筆新紀錄；至少 5 道菜有 2 個人以上做過；累計至少 5 次接著朋友做（四項都達到） | 資料表：每週發佈的紀錄數；同一道菜的不同作者數；`continue` 來源的筆數 |
| 階段三後半開工（L2） | 在用的人 30 人以上或累計 500 筆紀錄；至少 10 道菜各有 3 個人以上做過；至少 3 條接著做傳到第二代（任兩項） | 資料表：同上；族譜深度 |
| 階段三 | 有人收下朋友的改法；有的菜傳到第三代 | 資料表：`adopt` 來源的筆數；族譜深度 ≥ 3 的菜數 |
| 正式邀請後（約 15 人） | 四週內每週至少 5 筆新紀錄；自然發生至少 3 次「看到朋友煮，真的去煮來貼」 | 資料表：每週發佈的紀錄數；`continue` 來源、而且來源的作者是好友的紀錄數 |

- 「看到朋友煮，真的去煮來貼」從族譜算（`CookSource`），是統計數字，不讀任何人的內容。
- 「沒有人催」靠產品本身保證：App 不發催促通知；驗收期間你也不私下提醒測試者。

### 人數變多之後的主指標：每月有「傳菜」的人數比例

**當月至少做過一件事**的使用者，佔當月有打開 App 的使用者比例：

- 接著朋友做了一道菜（`continue`）
- 收下了朋友的改法（`adopt`）
- 自己的紀錄被朋友接著做或收下

它直接反映產品的核心：菜在朋友之間傳下去。只是發紀錄、按反應不算在內（看輔助指標）。人數到 50 人以上再開始看，前三個月先累積基準值，不在上線前訂目標。

### 輔助指標

| 面向 | 指標 | 回答的問題 | 資料來源 |
|------|------|-----------|---------|
| **記錄** | 每月有發紀錄的人數；同一道菜做第二次以上的比例；草稿變成發佈的比例；開始發紀錄後完成的比例；有寫做法和心得的比例；有參考連結的比例；從選照片到發佈花多久；平均照片數 | 一個人用是不是就有價值、發紀錄順不順 | 資料表＋事件 |
| **想做** | 收進想做的次數與來源（朋友的紀錄、一道菜的頁面、分享進來的網址）；分享到動態的比例（預設打勾，看多少人取消）；想做變成「做出來了」的比例 | 想做是不是靈感的入口 | 資料表＋事件 |
| **傳下去** | 接著做、下次試試、收下的次數；從比較的差異標籤按下次試試、之後真的收下的次數；族譜的平均深度與最深；同一個祖先配在一起的次數 | 菜有沒有在朋友之間長大、比較版本有沒有讓人學到新做法 | 資料表＋事件 |
| **互動** | 每則動態平均收到的反應與留言；紀錄和想做各自的互動；留言裡有回覆的比例；作者刪別人留言的次數 | 動態有沒有讓人想說話 | 資料表 |
| **動態** | 看到「你已經看完朋友最近的分享了」的比例；點「有新的分享」的次數 | 動態夠不夠、會不會太多 | 事件 |
| **好友** | 每人平均好友數；從邀請連結、好友代號、可能認識的人加好友的比例；不看動態、移除、封鎖的次數 | 圈子有沒有長起來、有沒有不舒服 | 資料表＋事件 |
| **留存** | 註冊後第 1、2、3 個月還有打開的比例；**隔一個月以上才回來的人**，回來後當月有沒有發紀錄或傳菜 | 偶爾用的人是否仍覺得有價值 | 事件 |
| **新手引導** | 每一步的完成、跳過、流失比例 | 哪一步讓人卡住 | 事件（見 [12](12-onboarding.md)） |
| **AI 整理** | 一道菜被字典直接認出的比例、交給 AI 才認出的比例、都認不出的比例；AI 判斷的改多少和作者選的不同的比例；整理被丟掉的項目比例 | 背景整理準不準 | 資料表＋AI 用量紀錄 |
| **穩定度** | 照片上傳失敗率、參考連結抓不到卡片的比例、權限錯誤 | 哪裡讓人挫折 | 事件＋錯誤紀錄 |
| **成本** | 每人每月 AI 成本、照片儲存量 | 營運是否健康 | AI 用量紀錄、Storage |

### 功能使用率

每個功能算「**本月有打開 App 的人當中，用過至少一次的比例**」，分成兩個數字：

| 數字 | 意思 | 低的時候要改什麼 |
|------|------|----------------|
| **到達率**：進到這個畫面或入口的人數比例 | 有沒有被發現 | 入口位置、導覽 |
| **完成率**：進到畫面後完成主要動作的比例 | 用了喜不喜歡、順不順 | 功能本身的流程與介面 |

人數少的時候只看次數。

---

## 三、資料從哪裡來

### 1. 現有資料表（不用另外記錄）

紀錄、版本、血緣（`CookSource`）、想做、下次試試、動態、反應、留言、好友本來就存在 Postgres。驗收門檻、傳下去與互動的指標，用 SQL 匯總就能算出來，只算數量，不讀內容。

### 2. 產品事件（記錄操作過程）

資料表只看得到結果，看不到過程，例如「選了照片卻沒有發佈」。事件格式見 [05 ProductEvent](05-data-model.md#營運事件與錯誤)。

**事件清單**（名稱用「區域.動作」；屬性只能是白名單內的列舉、整數、布林，不能是自由文字）。白名單寫在 `packages/core/src/track/events.ts`，前端和 `track` 函式共用；各事件等對應的畫面做好時再加進白名單。一個事件最多 19 個屬性、列舉值最長 32 個字元（資料表的限制；超過會讓同一批事件全部寫不進去，有測試比對事件清單）。

| 區域 | 事件 | 屬性 | 階段 |
|------|------|------|---|
| App | `app.open`（回到前景；30 分鐘內算同一次）、`screen.view`（換頁時） | `screen`（固定的畫面代碼，不是路徑：`home`、`mine`、`wishes`、`wish_collection`（想做的清單頁）、`wish_collections`（清單的列表）、`person`（朋友的頁面）、`me`、`settings`、`trash`、`drafts`、`record`、`cook`、`history`、`share`、`friends`（加好友頁、封鎖清單；好友清單在「我」頁，記成 `me`）、`notifications`（通知中心）、`feedback`（回報問題與你的回報）、`footprint`（拼一張）、`cook_card`（做成圖卡）、`onboarding`、`other`）；`installed`、`platform` | 一 |
| 發紀錄 | `cook.start`、`cook.photos_picked`、`cook.publish`、`cook.abandon`、`cook.draft_saved`、`cook.draft_published` | `entry`（`plus`、`wish`＝想做清單的「我做了」、`friend_cook`＝朋友紀錄的「我也做了」、`dish_page`＝一道菜或版本的「又做了一次」、`share_in`＝分享進來）；`photoCount`；`hasBody`；`bodyLength`（`none`、`short`、`long`，分界 50 字）；`sourceContinue`、`sourceAdopt`、`sourceAncestor`（有沒有各種來源，各一個布林；階段一只有 `sourceAncestor` 會是 true）；`visibility`；`distanceSet`（作者有沒有選改多少）；`newVersion`（這筆建立了新版本）；`cook.abandon` 帶 `step`（`photos`、`write`）；`cook.photos_picked` 帶 `picked`（選了幾張，超過 10 記 11）與 `cancelled`；`cook.publish` 帶 `moment`（`none`、`wish_done`、`continued`、`second_time`（舊版 App 的接著朋友做是 `first_continue`））與 `lookInvites`（勾了幾位朋友來看） | 一 |
| 紀錄 | `cook.edited`（發佈後補寫）、`cook.starred`、`cook.deleted`、`cook.restored`、`version.branched`（另開版本） | `field`（`body`、`title`、`links`、`date`、`photos`）；只記改了哪一類 | 一 |
| 參考連結 | `link.pasted`、`share_in.received` | `kind`（`video`、`article`、`post`、`link`）；`result`（`ok`、`partial`、`failed`）；`where`（`cook`、`wish`）。不記網址 | 一 |
| 想做 | `wish.add`、`wish.cooked`、`wish.marked_done`（先標成做過了）、`wish.deleted` | `entry`（`friend_cook`、`friend_wish`＝朋友分享的想做的「我也想做」、`dish_page`、`share_in`、`link`＝貼上網址、`manual`＝只寫菜名）；`shared`（有沒有分享到動態） | 一 |
| 想做的清單 | `wish_collection.created`、`wish_collection.deleted`、`wish_collection.items_changed` | `entry`（`header`＝想做頁頂端列的「新清單」、`wish_panel`＝新增想做的面板、`add_to_sheet`＝卡片的「加入清單…」、`picker`＝清單頁的「從想做挑…」、`remove`＝卡片的「從這個清單拿掉」；`deleted` 不帶）；`items_changed` 帶 `added`、`removed`（這一次加進、拿掉幾則）。不記清單名稱 | 二 |
| 下次試試 | `try_later.add`、`try_later.asked`、`try_later.adopted`、`try_later.dismissed` | `try_later.add` 帶 `from`（`cook`＝整筆、`compare`＝比較的差異標籤）；`try_later.asked` 是發紀錄時問了「有用上嗎？」，帶 `count` | 三 |
| 比較版本 | `compare.shown`、`compare.full_opened` | `compare.shown` 帶 `kind`（`friend`、`own`）與 `changeCount`；`compare.full_opened` 是按了「看兩份完整做法」 | 三 |
| 動態 | `feed.end_reached`、`feed.new_loaded`、`feed_recap.shown`、`feed_recap.opened` | `feed_recap.shown` 是近況卡片出現、`feed_recap.opened` 是點卡片上的照片進紀錄；不記人與菜 | 二 |
| 通知 | `notification.opened` | `type`（點開的通知類型：`wish_your_cook`、`continued_your_cook`、`adopted_your_cook`、`comment`、`comment_reply`、`reaction`、`invitee_joined`、`friend_request`、`look_invite`、`feedback_reply`） | 二 |
| 互動 | `social.reaction`、`social.reactors_opened`、`social.comment`、`social.comment_deleted`、`social.comment_reaction` | `target`（`cook`、`wish`、`welcome`）；`social.reaction` 帶 `kind`（反應代碼）與 `added`（按下或取消）；`social.reactors_opened` 是點「N 人按了」打開誰按了的面板，帶 `of`（`post` 動態、`comment` 留言）；`social.comment_reaction` 是按或取消留言的愛心，帶 `added` 與 `reply`；`social.comment` 帶 `reply`；`social.comment_deleted` 帶 `by`（`commenter`、`post_author`） | 二 |
| 一道菜 | `dish.view`、`lineage.view`、`search.performed` | `entry`（`feed`、`cook`、`search`、`my_dishes`）；`search.performed` 帶 `resultType`（`dish`、`friend`、`none`）；不記搜尋的字 | 三 |
| 好友 | `friend.added`、`friend.muted`、`friend.look_muted`、`friend.removed`、`friend.blocked`、`friend.suggestion_dismissed`、`welcome.hidden`、`invite.created`、`invite.shared`、`invite_card.shown`、`invite_card.closed` | `via`（`invite`、`friend_code`、`suggestion`、`welcome_card`、`person`）；`invite_card.shown` 帶 `first`（是不是第一次）；`invite_card.closed` 帶 `action`（`invite`、`dismiss`）；`friend.added` 在送出好友邀請（或對方已經邀請過我、直接成為好友）時記；`invite.created` 在產生邀請連結時記；`invite.shared` 帶 `channel`（`copy`、`share`） | 二 |
| 通知 | `notification.opened` | `type`（通知的種類） | 二 |
| 推播 | `push.ask`、`push.permission`、`push.toggled` | `push.ask` 是 App 自己的說明面板：`reason`（`cook_activity`＝第一次看到有人想做或接著做自己的菜、`wish_shared`＝分享想做之後）、`answer`（`accepted`、`declined`、`needs_install`＝iPhone 還沒加到主畫面所以改成引導）；`push.permission` 是系統權限視窗的結果 `result`（`granted`、`denied`、`dismissed`）；`push.toggled` 是設定頁的開關，帶 `enabled`；不記裝置與訂閱 | 三 |
| 新手引導 | `onboarding.step` | `step`（`vision`、`install`、`inviter_cooks`、`done`）；`action`（`start`、`complete`、`skip`） | 一 |
| 設定 | `settings.changed` | `key`（`default_visibility`、`share_wish_default`、`notify`、`theme`、`analytics`、`feed_order`、`suggest_me`、`show_suggestions`）；只記改了哪一項，不記值 | 一 |
| 圖 | `footprint.shared`、`cook_card.shared` | `footprint.shared` 帶 `range`（`all`、`year`、`recent`）、`layout`（`grid`、`timeline`）；兩種都帶 `size`（`post`、`story`）與 `result`（`shared`＝系統分享選單送出、`cancelled`、`downloaded`）；`cook_card.shared` 帶 `withBody`。不記菜名與張數 | 二 |
| 回報 | `feedback.sent` | `kind`（`bug`、`idea`）；`screenshots`（幾張，0–3）；不記文字 | 二 |
| 錯誤 | `error` | `kind`（`photo_upload`、`link_fetch`、`permission`、`network`） | 一 |

- 前端送事件時批次送出（每 10 秒、離開畫面時再送一次，一批最多 50 個），不影響操作速度；送不出去就丟掉，不重試、不暫存；沒登入不送。`track` 函式只收白名單裡的事件與值，不合格的丟掉、其他照收。
- **錯誤紀錄和 `error` 事件分工**：錯誤紀錄（`error_logs`，[04 ADR-21](04-architecture.md#adr-21錯誤紀錄自建在-supabase)）記錯誤的類型與位置，給排查用，不帶分析 ID；`error` 事件只記上面 4 類的次數，給「穩定度」指標用。
- 使用者關掉「參與使用統計」時，後端照樣檢查（關著就整批不記）。
- 原始事件保留 **13 個月**，每月匯總成統計表後，舊的原始事件刪除；匯總結果長期保留。
- 事件裡存的是每人一組隨機的**分析 ID**，不是使用者 ID；對照表只有後端的匯總排程讀得到，刪除帳號時刪掉對照，留下的事件就無法對回這個人。
- 新增事件要更新這份清單與隱私說明，不能在程式裡隨意加。

### 3. 直接問人（質性）

| 方式 | 頻率 | 說明 |
|------|------|------|
| 回饋收件匣 | 隨時 | 設定頁的「回報問題／給建議」，在後台的回饋收件匣看（見 [02 N 節](02-features.md#n-管理後台)） |
| 訪談 | 每季 3–5 人、每人 20 分鐘 | 特別找**很久沒打開的人**和**新加入的人**；問「上次打開是為了什麼」「看到朋友的哪一道菜想做」 |

---

## 四、在哪裡看

### 後台的「產品數據」模組（階段二）

| 區塊 | 內容 |
|------|------|
| 開工的門檻 | [18 第三節](18-implementation-plan.md#三等門檻再做) L1、L2 的每一項：目前的次數、要到多少、達到了嗎（打開時現算，算法見下面） |
| 主指標 | 每月有傳菜的人數比例（人數夠了才顯示），最近 12 個月的趨勢 |
| 輔助指標 | 記錄、想做、傳下去、互動、動態、好友、留存、AI 整理、穩定度、成本，各一張月趨勢 |
| 漏斗 | 發紀錄（開始 → 選好照片 → 發佈）、想做（收進 → 做出來了）、新手引導每一步 |
| 功能使用率 | 每個功能的到達率與完成率，標出「沒被發現」和「用了但沒完成」 |
| 留存 | 依註冊月份分組的回訪表（以月為單位） |

**開工門檻的算法**（全站次數，沒有分組）

| 名詞 | 怎麼算 |
|---|---|
| 紀錄 | 已發佈、沒有刪除、作者還在的紀錄 |
| 週 | 台灣日曆，最近 28 天（含今天）切成四段，每段 7 天 |
| 在用的人 | 最近 28 天發佈過紀錄的人 |
| 幾人做過的菜 | 字典裡的一道菜，紀錄的不同作者數；字典認不出的菜不算 |
| 接著朋友做 | `continue` 來源的紀錄數；收下改法不算 |
| 傳到第二代的條數 | 原作是第一代，被朋友接著做一次就傳到第二代。一條以起頭的原作算，多人接著做只算一條 |

- 一律只顯示匯總；分組少於 5 人時顯示「人數太少」。
- 不提供查詢單一使用者事件的功能。AI 用量的「每位使用者用量排行」只用於成本與用量保護，不放行為資料。

### 自己深入分析

想自己做交叉分析時，用一個**唯讀資料庫帳號**連接免費的報表工具（例：Metabase）。這個帳號只能讀「匯總後的統計表」與事件（不含使用者 ID），讀不到紀錄、留言等內容表。

### 檢視節奏

- **驗收期間**：每週看一次目前階段的門檻。
- **每月**：挑一到兩個最明顯的問題（流失最多的一步、使用率最低的功能）。
- **每季**：做一輪訪談，確認數字背後的原因。
- **改版前後比較**：改一個流程後，比較前後各一個月。人數少，**不做 A/B 測試**。

---

## 五、刻意不做的

| 不做 | 原因 |
|------|------|
| 第三方分析工具（Google Analytics、Mixpanel 等） | 資料會送到別的公司 |
| 錄下操作畫面（session replay）、熱點圖 | 看得到太多私人內容，違反「看不到別人的生活」 |
| 每日活躍、連續天數當目標 | 違反「偶爾用也完整」，會把產品優化成催促使用者 |
| 對使用者顯示任何使用統計 | 產品原則：不顯示頻率與次數 |
| 用行為資料排動態 | 動態的排序只用血緣、想做、同一道菜這些關係（見 [03](03-ai-design.md#排序與挑時機程式的規則)），不用誰看了多久、點了什麼 |

---

## 六、上線時程

| 階段 | 內容 |
|------|------|
| 階段一 | 事件記錄：App、發紀錄、紀錄、參考連結、想做、新手引導、設定、錯誤；隱私說明先口頭告知記錄範圍（「參與使用統計」的開關在公開上線前加回）。驗收門檻直接查資料表 |
| 階段二 | 補上動態、互動、好友、通知的事件；後台「產品數據」模組；第一次季訪談 |
| 階段三 | 下次試試的事件；傳下去的指標 |
| 之後 | 一道菜的事件（`dish.view`、`lineage.view`、`search.performed`，等一道菜的頁面做好）；微問卷（每人每月最多一題，完成某件事後輕輕問一句 👍／👎，可以直接關掉，關閉使用統計的人不會出現；事件 `survey.answered` 帶 `question`、`answer`）；依需要增加事件；唯讀帳號接報表工具；人數夠了開始看主指標的比例 |

---

## 七、之後可以擴充與檢討

上線後依實際使用再看的事。類型：**擴充**＝之後可以加的功能；**優化**＝讓現有的更好；**檢討**＝回頭確認當初的決定還對不對。全部項目依時間整理在 [08 第四部分](08-open-items.md#四之後可以擴充優化或檢討)。

| 項目 | 類型 | 什麼時候看 | 怎麼判斷 |
|------|------|-----------|---------|
| 產品數據改用比例 | 檢討 | 人數變多之後（約 50 人） | 開始看主指標的比例，次數門檻退成輔助 |
| 只有照片、沒有做法的紀錄 | 檢討 | 階段二上線後 | 沒寫做法和心得的比例很高，又很少人接著做時，重新想怎麼讓做法自然寫出來（見 [02 A 節](02-features.md#a-發一筆紀錄)） |
| 想做分享的預設 | 檢討 | 階段二上線一個月後 | 大部分人都取消「同時分享到動態」時，檢討預設值或文案 |
| 改多少有沒有人選 | 檢討 | 階段三上線後 | 很少人選、或常和 AI 的判斷不同時，檢討要不要留這個欄位 |
