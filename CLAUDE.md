# 今仔日煮啥（煮啥）

親友之間一起把菜越做越好的地方：記下自己做的每一次，接著朋友的版本做出自己的版本；AI 只在背後整理。只做台灣人。可安裝到手機的 PWA，資料只存在雲端。

目前狀態：**規格已照新方向改寫完（第零步），舊功能的前端（1-01）與後端（1-02）已清掉，只做台灣繁中、字典已瘦身（1-03）、視覺基礎與外殼（1-04：色票與深色模式、共用元件、底部分頁列「動態、＋、我的」）、一道菜的字典擴充到約 900 道（1-05）、階段一的資料表與權限（1-07）、發紀錄與版本的函式（1-08）、參考連結（1-09）、發一筆紀錄的畫面（1-10）、我的菜與成長紀錄與一筆紀錄與草稿列表（1-11）、想做與分享進來（1-12）、背景整理（1-13，評估集還沒做完）、資訊架構調整（1-14：底部分頁列五格「動態、我的菜、＋、想做、我」），個人檔案、設定、最近刪除（1-15）、新手引導與空畫面與產品事件（1-16）、這一次的名字與內文格式（1-17）、用了（1-18）、發紀錄與外殼的小調整（1-19：「發一筆紀錄」「我做了」「又做了一次」先進 5a-0 再按「選照片」，「＋」面板草稿列顯示菜名，我的菜分段切換有方格圖示，共用 `Sheet` 換頁自動關，底部分頁列是只有圖示的浮動膠囊）**：**階段一的程式都做完了**，還沒做的是：瀏覽器與真機補驗、1-13 的評估集。App 只剩登入、新手引導（歡迎、安裝、發第一道菜、收尾；`features/onboarding/`，發第一道菜接到一般的發紀錄流程，`App.tsx` 的 `OnboardingGate` 放行 `/record`）、「動態」（列出自己最近發佈的紀錄）、「＋」面板（「發一筆紀錄」「收進想做」都已開放）、「我的菜」「想做」「我」（含外觀切換）與管理後台；後端有帳號與邀請、後台、大頭貼、AI 用量保護與背景任務佇列（任務只有 `organize_cook`）、產品事件、一道菜／食材／手法／廚具的字典，以及階段一的資料表（版本、紀錄、來源、祖先、想做、整理過的差異、紀錄的照片）：App 只能讀，寫入經資料庫函式：`save_cook`、`publish_cook`（含菜名比對字典）、`update_cook`、`star_cook`、`set_version_label`、`delete_cook`、`restore_cook`、`add_wish`、`delete_wish`、`restore_wish`，讀取有 `my_dishes`、`version_history`；每日維護會處理到期的紀錄與想做（整筆刪除或留墓碑）；前端資料存取層在 `apps/web/src/data/cooks.ts`、`wishes.ts`；參考連結：`packages/core` 的 `links` 模組（網址 → 統一鍵值）、`link` Edge Function（`rate_check`、短網址轉址、oEmbed 與 OpenGraph、`upsert_ancestor`，含 SSRF 防護）、前端 `data/links.ts` 與祖先卡片 `features/links/AncestorCard.tsx`（發紀錄的「參考了」區塊已用到）；發一筆紀錄的畫面在 `features/record/`（`/record` 是 5a-0 的入口、選好照片換成 `/record/:id`＝第一步（5a-0／5a），`/record/:id/write`＝第二步（5b），第二步的「‹」「+N 編輯」退回第一步、不疊頁；第一步「‹」依 `leaveFirstStep` 決定直接離開或問「要存成草稿嗎？」（「不存」用 `delete_cook` 整筆刪掉），第二步右上「存草稿」退兩頁離開（`exitDelta`）；多行輸入框的字數上限用 `text_limits()` 函式讀 `app_config.text_limits`（`useTextLimit`）；草稿每次有改動就經 `save_cook` 存到雲端，照片先傳到 Storage、傳完才寫進草稿；「＋」面板有草稿時多一列「繼續上次的草稿」）；背景整理（1-13）：`publish_cook`／`update_cook` 經 `private.enqueue_organize_cook` 排 `organize_cook`（發佈時馬上、補寫文字後 5 分鐘，同一筆只排一個）；`background-jobs` 函式（`handle.ts` 流程、`organize.ts` 提示詞與程式再檢查）領任務 → `organize_cook_context` → Claude → `complete_organize_cook`，寫 `cook_diffs`，AI 認出一道菜時寫回版本的 `dish_id`（`dish_matched_by = 'ai'`）；成長紀錄的時間軸每一筆顯示差異標籤。這個函式需要 Supabase secrets 的 `ANTHROPIC_API_KEY`。評估工具在 `evals/organize-cook/`（格式、示範資料、`pnpm eval:organize`）；30 組真的評估集要使用者提供或一起編，結果寫進 `spikes/README.md` 第 14 節，所以 18 的 1-13 還沒打勾。技術驗證（1-06）已做完文件查證與網址正規化，分享選單與照片選擇器還要使用者在真機測（步驟在 `spikes/README.md` 第 13 節）。自己已發佈的紀錄一頁一頁載入（`data/cooks.ts` 的 `listPublishedCooks`，用 `published_at` 加 `id` 當游標；動態與「每一次」照片牆共用，最下面按「載入更多」 `features/mine/PublishedCooks.tsx`）。路由：`/`（動態）、`/dishes`（我的菜：`MinePage` 分段切換「每一次」`CookWall`／「每道菜」`MyDishes`）、`/wishes`（想做）、`/me`（我：頭像、暱稱、外觀、安裝、帳號；草稿列在「我的菜」最上面）。我的菜、成長紀錄、一筆紀錄、草稿列表在 `features/mine/`（路由 `/history/:versionId`、`/cook/:id`、`/drafts`；「又做了一次」開照片選擇器後帶菜名與版本進 `/record/:id`）。想做與分享進來在 `features/wish/`：收進想做的面板（`WishSheet`／`WishForm`，網址可不填、貼上後解析成祖先卡片）、「想做」分頁（`features/wish/WishesPage`、`WishList`，每筆有「我做了」與刪除、可復原）、`/share`（manifest 的 `share_target`，Android 分享選單進來；網址放在 `url` 或 `text` 都抓得到）；「我做了」與分享頁的「直接發紀錄」經路由 state 的 `from`（菜名、來源、想做 ID）帶進發紀錄，草稿的 `wish_id`（`save_cook` 建立草稿時就存）讓 `publish_cook` 發佈時把那筆想做標成做出來了，從草稿列表接回來也一樣；iPhone 沒有分享選單，走表單的貼上欄位與「貼上」鈕。個人檔案與設定（1-15，`features/me/`）：「我」頁（`MePage`）只有頭像、暱稱、一句自我介紹（`user_identities.bio`，上限來自 `app_config.text_limits.bio`）、右上角設定入口，以及還沒安裝成 PWA 時才出現的「加到主畫面」一列；`/settings`（`SettingsPage`）有外觀（存在手機瀏覽器）、發紀錄的預設可見範圍（`user_settings.default_visibility`）、參與使用統計（`analytics_opt_out`）、最近刪除入口、帳號與登出；`/trash`（`TrashPage`）列出保留期限內的已刪除紀錄與想做，可以復原，期限用 `deletion_retention_days()` 算成到期日。產品事件（1-16）：白名單在 `packages/core/src/track/events.ts`（階段一：App、發紀錄、紀錄、參考連結、想做、新手引導、設定、錯誤），資料庫的名單是 `private.product_event_names()`（有測試比對）；前端 `data/track.ts` 的 `track()` 在各畫面的操作處呼叫，只記操作不記內容，「參與使用統計」關掉時後端整批不記；畫面代碼由 `features/shell/ScreenTracker.tsx` 對應路由。各空畫面（動態、我的菜、想做）用 `features/shell/EmptyState.tsx`，「我」頁的 `FirstCookCard` 是沒做 ⑤ 時的溫和卡片。副標題（1-17、1-19 由 `subtitle` 改名）：`cooks.subtitle`（選填、上限來自 `app_config.text_limits.subtitle`、空字串存 `null`），`save_cook`、`update_cook` 的 `p_fields` 收 `subtitle`，`version_history` 每筆帶 `subtitle`，`organize_cook_context` 一併給 AI；發紀錄 5b 的菜名與副標題合成一塊輸入區（補寫也有副標題），一筆紀錄頁（菜名下一行）、成長紀錄（小標籤）、動態卡片（菜名後「・颱風天」）顯示。內文格式：`packages/core` 的 `body` 模組（`parseBody`：段落、列點、編號、http／https 連結，其他符號當一般文字）；前端 `features/body/`（`CookBody` 用 React 元素顯示、`CookBodySummary` 是動態卡片兩行摘要且連結不能點、`MultilineInput` 是原生 textarea、沒有工具列，清單行換行自動接續，邏輯在 `listEdit.ts`）。用了（1-18）：`cook_sources.kind = 'uses'`（`source_cook_id` 指向自己已發佈、做的日期不晚於這一筆、不是自己本身的紀錄，最多 5 個、不重複，不進族譜與 `posts`）；`save_cook`、`update_cook` 的 `p_sources` 收 `{ kind: 'uses', source_cook_id }`，規則在 `private.apply_cook_sources` 與 `private.check_cook_uses`（`publish_cook` 發佈時再檢查，已刪除的來源在發佈時拿掉），錯誤是 `source_invalid`（`detail`：`not_found`、`too_late`、`too_many`、`duplicate`、`self`、`cycle`）；讀取用 `cook_uses`（「用了」與「用在」），來源刪除後顯示「已刪除的紀錄」；`organize_cook_context` 多帶 `uses`（菜名）；字典補了「常被拿來用的」一類（約 919 道）；畫面在 `features/uses/`（`UsesSheet` 挑選面板、`UsedCookRow` 小卡、`UsesSection` 一筆紀錄頁的「用了」「用在」），接進 `features/record/SourcesBlock.tsx`；權限測試在 `supabase/tests/46_cook_uses.sql`。階段二已做：社群資料表與可見範圍（2-01）：`friendships`、`friend_preferences`、`blocks`、`posts`、`comments`、`reactions`、`notifications`（App 只能讀，通知可以標已讀與刪除；寫入函式在之後各段）；判斷函式在 `private`：`friend_ids`、`is_friend`、`is_blocked`、`is_friend_of_friend`、`identity_level`、照場地規則的 `can_view_cook`、`can_view_version`、`can_view_post`，版本、想做（分享出去的）、祖先、公開身分（加上「在看得到的動態底下留言的人」）的讀取政策都改成照可見範圍；`posts` 由紀錄、版本、想做的觸發器同步；前端「我的版本」「想做」清單改成明確限定自己的 `user_id`（朋友的也讀得到了）；權限測試在 `supabase/tests/45_social_visibility.sql`，技術驗證與速度在 `spikes/README.md` 第 15 節（動態不能只靠 RLS，`feed_page` 要先取好友清單）。整理照片的拖曳（1-24）：目前這張用照片 ID 記，拖曳邏輯（落點、讓位、自動捲動）是 `features/record/photoDrag.ts` 的純函式（有單元測試），`PhotoStage.tsx` 的縮圖跟著手指、其他縮圖讓位、放開才呼叫 `onMove`（草稿只存一次），手感還要真機確認。動態卡片的照片橫滑（1-23）：`listPublishedCooks` 每筆帶 `photos`（全部照片的小圖與動態用大圖路徑，照順序），動態卡片用 `features/shell/PhotoSwiper.tsx`（scroll-snap 一次一張、單張不能滑、右上角「1 / N」、滑動結束不誤觸點擊），照片牆仍只用第一張的小圖，手感還要真機確認。讀取中的骨架（1-20）：共用元件在 `ui/Skeleton.tsx`（動態卡片、照片牆、每道菜方格、列表；`AppLoadingScreen` 是打開 App 時的動態骨架，用在登入還原與新手引導判斷），光的掃動在 `styles.css` 的 `.skeleton`，`GoogleGate` 對這台手機確認過的帳號（localStorage 的 `confirmed-account:<使用者 ID>`）直接放行、確認在背景做，失敗才擋下。菜名建議與自動填（1-22）：`suggest_dish_names`（自己已發佈的菜名在前，再來字典的名稱與別名）、`dish_name_in_text`（文字裡最長的字典菜名或別名）兩個資料庫函式，前端 `data/dishes.ts`；發紀錄 5b 的菜名建議用前者，收進想做抓到祖先標題後菜名還空著就用後者自動填（`WishForm`），權限與比對測試在 `supabase/tests/47_dish_name_suggest.sql`。共用的多行輸入框（1-21）：`ui/MultilineInput.tsx` 是唯一的多行輸入框（原生 textarea、隨內容長高 `ui/autoGrow.ts`、清單自動接續 `ui/listEdit.ts`、可帶字數上限 `BODY_MAX`／`NOTE_MAX`），做法和心得、補寫、想做的備註都用它，想做的備註顯示用 `CookBody`；一句自我介紹（單行用途）與後台複製訊息的唯讀框不換。底部分頁列（1-25）：下緣離畫面邊緣 16px，在分頁首頁再點一次該分頁會平滑捲回最上面（`AppShell.tsx` 的 `SideTab`）。螢幕底部的間距（1-27）：貼底的留白一律「安全區域和最小間距取較大的」（底部面板 16、動作列 12、登入與新手引導與內頁 24），提示在分頁列或動作列上方 8px（兩者經 `features/shell/bottomUi.ts` 把高度登記到 `--bottom-ui`，取最大的），iPhone 真機待確認。只用 Google 登入（1-28）：登入頁與註冊頁一律是「使用 Google 登入」，email＋密碼只在本機開發（`import.meta.env.DEV`）與測試站／預覽網址（`netlify.toml` 的 branch-deploy、deploy-preview 設 `VITE_ENABLE_PASSWORD_LOGIN=true`）出現，判斷在 `features/auth/loginMethods.ts`；登入頁拿掉「忘記密碼」；LINE 等 App 內建瀏覽器開啟時 `InAppBrowserNotice` 提示改用 Safari／Chrome 並可複製連結；**正式站要等 Google OAuth 設好、測試站實際登入成功才能合併**。邀請朋友（2-02）：邀請連結不綁 email、一個連結一個人、14 天；每人的名額 `app_config.invite_quota`（預設 5，後台可調），`invites.counts_toward_quota`（使用者發的為真、後台發的為假）；`create_invite(p_id, p_note, p_plan, p_befriend_inviter, p_invited_by)` 登入的人走使用者的路（占名額、備註與方案用預設值，用完回 `invite_quota_used`）、服務權限走後台的路（不占名額）；`revoke_invite`、`my_invites`（含 `site_full`）；註冊靠 `complete_google_signup(p_token, …)`（Google 登入前把連結的 token 記在手機的 localStorage，登入後憑它認領並和邀請者成為好友），已有帳號的人經 `befriend_via_invite(p_token)`；hook 對 Google 一律放行，沒認領的帳號被 `is_active_user()` 擋住、每日維護的 `purge_unclaimed_accounts` 24 小時後刪掉；密碼註冊與重設密碼連結（`password_reset_links`）整個拿掉，`accept-invite` 只剩 `open`、`redeem_code`（兌換時換發新的 token）；前端 `data/invite.ts`、「我 → 邀請朋友」`features/invite/InviteFriendsPage.tsx`（路由 `/invite-friends`，從「我 → 好友」進來）、已登入點邀請連結 `features/auth/JoinInvitePage.tsx`、後台的邀請不填 email、系統設定與使用者清單有邀請名額；`index.html` 的靜態 OG 標籤供 LINE 預覽（真機驗證步驟在 `spikes/README.md` 第 16 節，還沒測）；權限測試 `supabase/tests/15_invites.sql`、`16_invite_codes_google_signup.sql`。**真正的 Google 註冊認領流程與 LINE 預覽要在測試站用真機試。** 好友與封鎖（2-03）：「我」頁的「好友」一列進 `/friends`（`features/friends/FriendsPage.tsx`：收到的好友邀請可確認或刪除、好友清單有頭像暱稱與最近做的一道菜、每位好友的「⋯」面板 `PersonSheet.tsx` 有不看動態、移除好友、封鎖，下面接邀請朋友、好友連結與 QR Code `/friend-link`、封鎖清單 `/blocks`）；資料函式 `my_friends`、`my_friend_requests`、`my_blocks`、`set_friend_muted`、`remove_friend`、`block_user`、`unblock_user`、`respond_friend_request`（封鎖同一個交易刪好友關係、不看動態設定與好友邀請通知）；好友連結：token 存在 `friend_links` 表（RLS 只有本人讀得到自己的那一列，寫入經 `my_friend_link`、`regenerate_friend_link`），別人打開 `/friend/:token`（`AddFriendPage.tsx`，`friend_link_preview` 看對方是誰、`accept_friend_link` 送出邀請並通知，對方已經邀請過我時直接成為好友；被封鎖時一律回「無效」；還沒登入的人先把 token 記在手機，登入後由 `PendingFriendLink` 接著走），QR Code 的網址多 `via=qr`（產品事件 `friend.added` 的 `via`）；`pending` 的好友邀請兩邊看得到對方的暱稱與頭像（`can_see_identity`）；前端資料存取層 `data/friends.ts`；產品事件 `friend.added`、`friend.muted`、`friend.removed`、`friend.blocked` 與畫面代碼 `friends`；權限測試 `supabase/tests/49_friends_blocks.sql`；`QrImage` 搬到 `ui/QrImage.tsx`（後台共用）。好友連結存 token 本體、不是雜湊（任何裝置都看得到同一條連結與 QR Code）。動態（2-04）：`feed_page(p_before_published_at, p_before_id, p_limit)` 回傳依 `kind` 分開的欄位（`cook`、`wish` 兩欄 jsonb，之後加新 kind 就多一欄）與 `has_more`；候選是自己的動態加上沒設「不看動態」的朋友（作者或場地），依時間排好再逐筆 `can_view_post`，同一頁裡再照 03 的規則調整（台北時間同一天內：跟我有關的先——同一道菜我做過或想做、參考同一個祖先；同一個人當天第三筆起往下排），游標用這一頁最舊的一筆；前端 `data/feed.ts`、`features/feed/`（`useFeed`、`useFeedFresh`「有新的分享」每分鐘看一眼最新一則、`FeedCards` 依 kind 選卡片、`FriendCookPage` 朋友的唯讀一筆紀錄頁，`CookRoute` 依作者分流 `/cook/:id`）；`features/shell/FeedPage.tsx` 有看完的提示、沒有朋友的邀請入口、朋友還沒發文的空畫面；產品事件 `feed.end_reached`、`feed.new_loaded`；權限與排序測試 `supabase/tests/50_feed_page.sql`。搜尋在階段三。歡迎新朋友與可能認識的人（2-04b）：`posts.kind` 多 `member_joined`（歡迎卡片沒有本體，ID 就是新朋友的使用者 ID，所以 `posts.id` 的 UUID v7 檢查只管紀錄與想做；作者＝新朋友、場地＝邀請者），`complete_google_signup` 在和邀請者成為好友時用 `private.create_welcome_post` 建立（旗標為假、已有帳號的人點連結加好友都不建），`private.can_view_post` 讓新朋友、邀請者、邀請者的朋友看得到（和任一方有封鎖的除外），新朋友刪帳號時由 `user_profiles` 上的觸發器一起刪，新朋友用 `hide_welcome_post(p_post_id)` 拿掉（留言、反應、通知跟著刪）；`feed_page` 多 `member_joined` 欄（`inviter_id`、`inviter_name`、`relation`：`self`／`friend`／`pending_sent`／`pending_received`／`none`）；`friendships.via` 多 `suggestion`；`send_friend_request`（朋友的朋友才送得出去，結果代碼和 `accept_friend_link` 一樣再加 `too_many_pending`，兩者共用 `private.request_friend`；30 天內被對方刪除過回 `requested` 但什麼都不做；同時最多 20 個還沒確認的邀請）、`friend_suggestions`（最多 10 位，共同好友多的在前，不給人數）、`dismiss_friend_suggestion`，兩張 App 讀不到的表 `friend_suggestion_dismissals`、`friend_request_declines`（`respond_friend_request` 刪除 `via = 'suggestion'` 的邀請時記一筆）；前端 `features/friends/` 的 `FriendSuggestions`（好友頁）、`PersonCard`（個人小卡）、`useSendFriendRequest`，動態的 `WelcomeCard` 在 `features/feed/FeedCards.tsx`，註冊頁多一行「加入後，{邀請者}的朋友會在動態看到你加入了。」；產品事件 `friend.suggestion_dismissed`、`welcome.hidden`，`friend.added` 的 `via` 多 `suggestion`、`welcome_card`、`person`；權限測試 `supabase/tests/51_welcome_suggestions.sql`。個人小卡目前只接在歡迎卡片與可能認識的人，其他動態卡片的頭像還沒接（要先知道和對方的關係）。接著做與分享想做（2-05）：`wishes.share_text`（動態的話，上限 `text_limits.wish_share_text`）與備註分開，想做這張表只有本人讀得到，朋友經 `feed_page` 的 `wish` 欄拿菜名、動態的話、祖先與做出來的紀錄（`cooked_cook_id`、`cooked_title`，看得到那一筆才給），不含備註；`add_wish` 多 `p_shared`、`p_share_text`，`set_wish_shared(p_id, p_shared, p_share_text)`（`null` 沿用、空字串清掉、取消分享時保留）；`cook_sources.kind` 多 `continue`、`adopt`：`save_cook` 的 `p_sources` 收 `{ kind: 'continue', source_cook_id }`（只有草稿能改、一筆最多一個、不能是自己的、作者要看得到，否則 `source_invalid`），`adopt` 只由發佈時產生；`publish_cook` 發佈時看不到的來源（`continue`、`uses`）直接拿掉，版本的第一筆有 `continue` 就寫 `continued_from_cook_id` 與 `venue_user_id`（來源的作者），接在已經有紀錄的版本後面記成 `adopt`，發佈後 `continue`、`adopt` 不能改；有人接著做或收下的紀錄不能真正刪除（`private.cook_is_referenced`）；「用了」可以挑作者看得到的朋友的紀錄，`cook_uses` 多 `author_id`；前端 `features/wish/`（`WishForm` 的「同時分享到動態」預設打勾、`WishShareSheet` 事後分享與改動態的話）、朋友的紀錄頁的「我也想做」「我做了」（路由 state 的 `from.continueCookId`）、發紀錄的「接著做」列（`SourcesBlock` 的 `ContinueRow`）、`features/feed/CookOrigin.tsx`（一筆紀錄頁的「接著…做」）、`UsesSheet` 的「我的／朋友的」分頁；產品事件 `wish.add` 多 `shared`；權限測試 `supabase/tests/52_continue_share_wish.sql`。**通知（`wish_your_cook`、`continued_your_cook`、`adopted_your_cook`）留到 2-07 一起建立；`UserSettings.shareWishByDefault` 還沒做，目前預設寫死為打勾；瀏覽器只驗到分享想做、朋友的紀錄頁與「我也想做」，想做清單的分享面板與「我做了」進發紀錄的接著做列還沒在瀏覽器驗。** 留言與反應（2-06）：`add_comment(p_id, p_post_id, p_text, p_parent_id)`（回覆只有一層、上層要沒刪除；重送同一個 ID 直接回傳；通知動態的作者 `comment` 或被回覆的人 `comment_reply`，經 `private.notify_merge` 依 `notification_merge_minutes` 併進還沒讀的同一則、自己與互相封鎖的不通知）、`delete_comment`（留言的人或動態的作者，軟刪除、記 `deleted_by`）、`toggle_reaction`（回傳按完是不是按著，每種最多一個）、`post_social(p_post_ids)`（一批動態的反應、留言數、最新一則留言，security invoker 所以照呼叫者的可見範圍與封鎖）；錯誤碼 `post_not_found`、`comment_not_found`、`comment_forbidden`、`comment_reply_invalid`；24 種反應的代碼與 emoji 在 `packages/core/src/reactions/kinds.ts`（`pinnedReaction`：紀錄與歡迎卡片是好好吃、分享的想做是流口水）；前端 `data/social.ts`、`features/social/`（`ReactionBar` 反應列：第一個固定、最多 5 種、不顯示人數，「＋」開 24 種的面板；`Comments`：留言串、回覆、刪除、`CommentsSheet`；`SocialSection` 用在自己與朋友的一筆紀錄頁），動態卡片三種（紀錄、分享的想做、歡迎）底下都有反應列與留言數，分享的想做多一行最新一則留言；`MultilineInput` 多 `minHeight`；產品事件 `social.reaction`、`social.comment`、`social.comment_deleted`；權限測試 `supabase/tests/53_comments_reactions.sql`。通知中心（2-07）：入口是動態頂端最右邊的鈴鐺（`features/shell/FeedPage.tsx`），有沒讀的就在鈴鐺右上角亮 9px 圓點、不顯示數字，底部分頁列沒有圓點；路由 `/notifications`（`features/notifications/NotificationsPage.tsx`，新的在前、點一則標已讀並前往、右上「全部已讀」、載入更多）；資料庫函式 `my_notifications`（帶暱稱與動態標題，照可見範圍與封鎖過濾）、`has_unread_notifications`、`mark_notifications_read`，共用規則在 `notifications` 的 BEFORE INSERT 觸發器（關掉的類別、封鎖、自己不建立；`private.notify_enabled`），`private.notify_merge` 也先看開關；`wish_your_cook` 由 `wishes` 的觸發器建立（分享的想做有來源紀錄時，同一個人對同一筆只通知一次），`continued_your_cook`／`adopted_your_cook` 由 `cooks` 變成已發佈的觸發器建立（作者看不到那一筆時不通知）；Realtime 訂閱自己的 `notifications`（`data/notifications.ts` 的 `subscribeNotifications`、`features/notifications/queries.ts` 的 `useNotificationsLive`），斷線時通知頁顯示提示、重連補讀；設定頁的通知開關五列（接著做與收下、留言與回覆各合成一列，存在 `user_settings.notify`）；產品事件 `notification.opened`、畫面代碼 `notifications`；權限測試 `supabase/tests/54_notifications.sql`。**本機 Realtime 要用 `supabase status` 的 JWT 格式 anon key 才連得上；雲端專案能不能連上 Realtime 還沒驗。** 分享到 App 外面與新手引導 ④（2-08）：`share/shareLink.ts` 的 `shareOrCopy`（有 `navigator.share` 用系統分享選單，使用者關掉算取消，不支援或失敗退回複製）；邀請（`InviteFriendsPage` 的「分享」「複製」）與一筆紀錄的連結（`share/useShareCook.ts`：自己的紀錄頁「更多」選單、朋友的紀錄頁右上）共用；紀錄連結是 App 內的 `/cook/:id`，已加入且看得到那一筆的朋友才打得開，公開分享頁（`share_links`、`share` 函式）是階段四。新手引導 ④（步驟代碼 `inviter_cooks`，在 ② 與 ⑤ 之間，`InviterCooksStep.tsx`）：`my_inviter()` 回邀請者（現在還是好友、沒封鎖才有），用 `listPublishedCooks` 讀最近 6 筆排成一排，點開看照片與心得，「想做」用 `add_wish`（來源是那一筆、不分享）；沒有邀請者、沒有紀錄或讀取失敗自動跳過、不記成已完成；權限測試 `supabase/tests/55_my_inviter.sql`。瀏覽器只驗到本機的有紀錄與沒紀錄兩種、分享的複製退回與 `navigator.share` 呼叫（用程式模擬），真機的系統分享選單與 LINE 還沒測。下一段是 2-09。留下來用的基礎（受邀制註冊、管理後台、照片處理、AI 用量保護與背景任務、產品事件與錯誤紀錄）見 18 第二節。還沒驗證與沒做的事記在 08。

## 溝通與文件

- 和使用者溝通、寫文件、寫介面文案，一律用**台灣繁體中文**，用台灣的說法（「食材」「影片」「設定」）。
- 文件只寫**最後定案的規格與目的**，不寫改版過程（「原本…後來改成…」、決策編號、日期）。過程留在 git 歷史。
- 文字要白話、句子短；名稱用使用者看得懂的說法，不用系統內部的名字。
- 實作和規格不一致時，先停下來問；確定之後**同時改程式和文件**，不讓兩邊分岔。

## 文件地圖（`docs/`）

| 要找 | 看 |
|------|-----|
| 產品原則、品牌 | 01 |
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
| 實作計劃（每一段做什麼、順序、用哪個模型） | 18 |
| 技術驗證的結果 | `spikes/README.md` |

## 技術組合

Vite＋React＋TypeScript 的 PWA（放在 Netlify）；Supabase（Postgres＋RLS、Auth、Storage、Realtime、Edge Functions、pg_cron）；AI 只在 `background-jobs` 的背景工作裡呼叫 Claude（每個任務的模型、effort、輸出上限在 `supabase/functions/_shared/ai-models.ts`）。專案結構見 04 ADR-11（pnpm monorepo：`apps/web`、`packages/core`、`dishes`、`ingredients`、`equipment`、`shared-types`、`supabase/`）。

## 開發慣例

**進行方式**
- 一個功能做成一條直線：資料表與 RLS → 權限的自動化測試 → 資料庫函式 → 前端資料存取層 → 畫面 → 端對端測試。
- 一個功能一個分支、一個 PR。照 `docs/18-implementation-plan.md` 的順序領下一段；做完把該段打勾、更新目前狀態。

**資料庫**
- 資料庫與資料存取層一律 snake_case；TypeScript 型別用 `supabase gen types` 產生，不手寫重複的型別。
- 每張表都要有 RLS，並先寫權限測試。權限全部由 RLS 判斷，不靠前端隱藏。
- 要改好幾張表的動作寫成 RPC（`save_cook`、`publish_cook`…），一次全部成功或全部不做。
- 雲端的 `service_role` 對資料表沒有預設的讀寫權限（本機比較寬鬆）：Edge Function 要直接讀的表明確 `grant select`，寫入走 `SECURITY DEFINER` 函式；pgTAP 用「收回權限」模擬雲端（見 `spikes/README.md` 04）。
- 衍生欄位由資料庫函式計算，不信任手機送來的值。
- ID 由手機產生（UUID v7）；`created_at`、`updated_at` 由資料庫設定。
- 列舉用 `text`＋`CHECK`，不用 Postgres 的 `ENUM`；`jsonb` 欄位用 `pg_jsonschema` 檢查格式，並帶 `schemaVersion`。
- 階段三做完、正式邀請朋友之前，只有兩三位測試者，App 的資料可以整個清掉重建：結構改動不用和前一版 App 相容、不支援舊資料，不用的欄位直接拿掉。架構改動需要清掉現有資料時，先告訴使用者。正式邀請之後，改成先加欄位、下一版才拿掉舊的。

**共用套件**（前端和 Edge Functions 都會用）
- 相對匯入一律寫 `.ts` 副檔名；前端 `tsconfig` 開 `allowImportingTsExtensions`。
- 只用標準的 JavaScript 與 TypeScript，不用 Node 或瀏覽器專屬的 API。
- Edge Runtime 相容 Deno 2.1，不要用更新版才有的 Deno 功能。

**介面與內容**
- 只做台灣繁體中文，不做語言切換：介面文字集中在一個檔案（`apps/web/src/i18n/zh-TW.ts`），不寫死在元件裡。字典與列舉的 ID 一律用英文代碼。
- 季節、節日、時令一律用台灣的日曆；只有時區跟著人走。
- 不顯示任何頻率、次數、連續天數，也不寫催促的文案（產品原則「偶爾用也完整」）；唯一的例外是自己還剩幾個邀請名額。
- 不做離線；網路斷了只顯示提示。不在手機暫存文字（草稿存到雲端）；沒傳完的照片暫存在手機。

**照片**
- 手機端轉 WebP，三種尺寸（1600／1080／400px）。瀏覽器不能輸出 WebP（iPhone 的 Safari）時用 `@jsquash/webp`，打開發紀錄頁時先預載。
- 轉檔前先讀出拍攝時間；重新編碼會拿掉 EXIF（含 GPS）。
- 一筆紀錄 1–10 張，用手機系統的照片選擇器；第一張就是代表照，不裁切（只有大頭貼裁成正方形）。照片檔先傳到 Storage，資料列一律經 `save_cook` 的 `p_photos` 建立；草稿自動存。

**AI**
- 介面上沒有 AI 說話的地方；AI 只在背後整理與連結（認出一道菜、整理差異、比較版本）。動態的排序與通知的時機用程式的規則，不叫 Claude。
- 前端不直接呼叫 Claude，使用者不等 AI；每個任務的模型、effort、輸出上限寫在後端設定檔（見 03〈模型選擇〉）。
- AI 只讀菜名、文字與祖先的標題，不看照片；輸出由程式再檢查一次（ID 要在候選裡、改動要在文字裡找得到根據，見 03〈程式再檢查一次〉）。

**隱私**
- 可見範圍全部在資料庫判斷（場地、族譜裡的名字與匿名節點、封鎖），見 04 ADR-16 與 02 I 節。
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
| 從本機資料庫產生型別 | `pnpm gen:types`（產生 `packages/shared-types/src/database.ts`，不要手改） |
| 檢查一道菜的字典（數量、別名衝突、近親、要你決定的清單） | `pnpm check:dishes` |

**部署**：前端由 Netlify 從 git 自動部署（`netlify.toml`）；每個 PR 由 GitHub Actions 跑型別檢查、測試、Deno 檢查、建置，以及資料庫的權限測試與型別是否過期（`.github/workflows/ci.yml`）。資料庫由 `.github/workflows/deploy-db.yml` 部署：PR 改到資料庫或字典時對測試專案試跑，合併到 `main` 後先部署測試專案、成功才部署正式專案；每次先套用 migration，再整批匯入字典。Edge Functions 跟著資料庫一起部署（`supabase/functions/`，儲存庫沒有的函式會從專案刪掉）；每週喚醒與孤兒照片檔掃描由 `.github/workflows/weekly.yml` 執行。
