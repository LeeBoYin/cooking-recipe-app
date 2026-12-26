# 05 資料模型

> 以 TypeScript 型別描述，對應後端 Postgres 的資料表。這份是**設計**：欄位的意義與理由；資料表清單、主鍵外鍵、權限表、資料庫函式等**實作細節**見 [16 後端實作規格](16-backend-implementation.md)。
>
> **命名**：這份文件用 camelCase 方便閱讀；資料庫與資料存取層一律用 snake_case（`cookedOn` → `cooked_on`），TypeScript 型別由 Supabase 從資料庫自動產生。
>
> **階段**：每個實體標上第一次需要它的階段（見 [06](06-roadmap.md#分階段計畫)）；migration 照階段加，這份寫的是全部做完的樣子。

## 共同欄位

```ts
// ── 時間型別──
type Instant = string;     // 時間點，ISO 8601 含時區，例 '2026-11-18T18:30:00+08:00'
type LocalDate = string;   // 某一天，'YYYY-MM-DD'，以使用者設定的時區解讀（做菜的日期）

type Visibility = 'friends' | 'private';   // 照場地規則給看得到的人看／只有自己（見〈可見範圍〉）
type Distance = 'same' | 'tweak' | 'major' | 'remix';   // 跟原版差多少，由小到大：照著做／小改（調味、份量）／大改（換食材、換手法）／魔改（變成另一種料理）

interface UserEntity {
  id: string;            // UUID v7，手機產生（樂觀更新時不用等伺服器）
  userId: string;
  createdAt: Instant;
  updatedAt: Instant;
  deletedAt?: Instant;   // 軟刪除：進「最近刪除」，保留期限內可以復原
}
```

- **時間點**（`Instant`）用在「什麼時候發生」：建立、發佈、修改、事件。
- **日期**（`LocalDate`）用在「哪一天」：做菜的日期。季節、「去年的這時候」都用它和台灣的日曆在查詢時算，不另外存。
- **只有台灣繁中**：目標使用者是台灣人（包括住在國外的），介面、字典、使用者的內容都當成台灣繁中，不存語言與地區（見〈設計備註〉）。

## 關聯圖

```mermaid
erDiagram
  Dish ||--o{ Version : "是哪一道菜"
  User ||--o{ Version : "我的版本"
  Version ||--o{ Cook : "每一次"
  Version |o--o| Cook : "標星的那次"
  Version |o--o{ Version : "另開的版本 (branchedFrom)"
  Cook ||--o{ CookSource : "參考了"
  CookSource }o--o| Cook : "朋友的紀錄（接著做、收下）"
  CookSource }o--o| Ancestor : "外面的祖先"
  Cook ||--o{ Photo : "照片 1–10 張"
  Cook ||--o| CookDiff : "整理過的差異（AI）"
  User ||--o{ Wish : "想做"
  Wish }o--o| Cook : "從朋友的紀錄"
  Wish }o--o| Ancestor : "從網址"
  Wish |o--o| Cook : "做出來了"
  User ||--o{ WishCollection : "清單"
  WishCollection ||--o{ WishCollectionItem : "放了哪些想做"
  Wish ||--o{ WishCollectionItem : "在哪些清單"
  User ||--o{ TryLater : "下次試試"
  TryLater }o--|| Cook : "想試的改法"
  Cook ||--o| Post : "發佈成動態"
  Wish ||--o| Post : "分享成動態"
  Post ||--o{ Comment : "留言"
  Post ||--o{ Reaction : "料理反應"
  Dish ||--o{ DishChangeStat : "大家常改的地方"
  Version ||--o{ VersionComparison : "版本之間的比較"
  User ||--|| UserIdentity : "暱稱、頭像、自我介紹"
  User ||--|| UserSettings : "設定"
  User ||--o{ Friendship : "好友（雙向）"
  User ||--o{ Block : "封鎖"
  User ||--o{ Notification : "通知"
```

**為什麼這樣分**

- **一道菜、版本、一筆紀錄**三層（見 [02 核心概念](02-features.md#核心概念)）：一道菜屬於所有人，版本和紀錄屬於個人。版本不能直接編輯，所以版本上幾乎沒有內容，內容都在紀錄上。
- **血緣記在紀錄上**（`CookSource`）：每一筆紀錄記自己參考了什麼，族譜從這些關係推算出來。用多對多的表，以後要放寬「接著做最多一個」不用改結構。
- **動態（`Post`）是一張獨立的表**：發佈的紀錄、分享出去的想做都各有一筆 `Post`，留言、反應、通知都只指向 `Post`。以後多一種動態（例如彙整卡片）不用改留言與反應；動態頁只查一張表；誰看得到只在 `Post` 判斷一次。

---

## 實體定義

### Dish — 一道菜（全站共用）

世界上本來就有的菜餚。大部分來自字典檔（隨 App 發佈，部署時匯入）；魔改的版本有人接著做時，會長出一道新的菜（階段三）。

```ts
interface Dish {
  id: string;                         // 字典：英文代碼，例 'tomato-egg'；新長出來的：'e-' 加 UUID
  origin: 'dictionary' | 'emerged';   // 匯入字典時只新增或更新 dictionary 的資料列，不動 emerged
  name: string;                       // 台灣的叫法，例 '番茄炒蛋'；emerged 的用那個版本的菜名
  aliases: string[];                  // 台灣人實際會寫的其他說法，例 ['蕃茄炒蛋', '番茄炒雞蛋', '西红柿炒鸡蛋']；簡體、英文、日文的寫法也放這裡，比對時都看
  relativeIds: string[];              // 近親，例：紅燒牛肉麵 ↔ 清燉牛肉麵；雙向寫在字典裡
  seasonMonths?: number[];            // 台灣的時令，例 [12, 1, 2]（階段四的食曆用）
  emergedFromVersionId?: string;      // emerged：從哪個版本長出來（記得祖先）
  deprecated?: boolean;               // 字典的 ID 不刪除，見〈字典 ID 永遠不刪、不改名〉
  replacedBy?: string;
}
```

- 階段一：字典的菜。階段三：新長出來的菜。
- **誰能讀**：登入的人都能讀。新長出來的菜只有名字和祖先版本的 ID，不含任何人的內容。
- **自立門戶**的條件（階段三）：作者選了魔改、菜名和原本那道菜不一樣、而且有別人接著做。三個條件都成立時，由資料庫函式建立新的 `Dish`，並把那條支線上的版本改指向它。

### Version — 版本（階段一）

一個人對一道菜的做法。第一次做某道菜時自動建立。

```ts
interface Version extends UserEntity {
  dishId?: string;                    // 是哪一道菜；對不到字典時先空著，等 AI 補
  dishMatchedBy?: 'dictionary' | 'suffix' | 'ai' | 'admin';   // dictionary：發佈時菜名和字典的名稱或別名完全相同；suffix：發佈時菜名的結尾、或去掉括號與切段後對到（背景整理可以改）；ai：背景整理認出來，或 AI 給的通用菜名和字典完全相同；admin：後台字典審查時修正或維持，之後 AI 與字典更新都不再改
  label?: string;                     // 版本名稱，例「快速版」「媽媽的做法」，1–20 字；預設的版本沒有名稱
  branchedFromVersionId?: string;     // 另開的版本：從自己的哪個版本開出來（一律指向最早那個版本）
  starredCookId?: string;             // 標星的那一筆；版本以它為準
  // ── 衍生（由資料庫函式寫，不信任手機）──
  continuedFromCookId?: string;       // 這個版本接著誰做：第一筆紀錄的「接著做」來源
  venueUserId?: string;               // 場地：接著做的那筆紀錄的作者；沒有接著做就是自己。那位作者刪除帳號後為空
}
```

- **我的菜怎麼分組**：有 `dishId` 就依它分組，沒有就依最早那個版本（`branchedFromVersionId ?? id`）。這樣 AI 還沒認出是哪道菜時，「快速版」也已經和原本的版本排在一起；之後 AI 認出兩個版本是同一道菜，也會自動排在一起。
- **顯示的名字**：`label`；沒有 `label` 時用標星那一筆的菜名，沒有星就用最近一筆的菜名。
- **另開的版本**一定要有 `label`，`dishId` 從原本的版本帶過來（第一筆發佈時；之後原版補上 `dishId` 時跟著補）。
- **新版本的資料列**在草稿存下「接在新版本」時就建立（`save_cook`，ID 由手機產生），因為草稿的 `versionId` 是外鍵；草稿改接別的版本或被丟棄、而且沒有其他紀錄時，空的新版本一起刪。`dishId`、場地等衍生欄位到版本的第一筆紀錄發佈時才算。
- **標星**只存在 `starredCookId` 一個欄位，所以一個版本同時只有一顆星。標星的紀錄刪掉時改成空的，畫面退回用最近一筆。
- **為什麼場地存在版本上**：可見範圍每一筆都要判斷場地，每次去查血緣太慢。真正的來源還是 `CookSource`，`venueUserId` 只是算好存起來（見〈衍生欄位〉）。
- 版本不能直接編輯，也不能單獨刪除：最後一筆紀錄真正刪除時，版本跟著刪除。所以版本沒有 `deletedAt`（其他實體都有）。

### Cook — 一筆紀錄（階段一）

某天做的那一次。

```ts
interface Cook extends UserEntity {
  versionId?: string;                 // 接在哪個版本後面；草稿可以還沒決定，發佈時一定要有
  title: string;                      // 菜名，必填，1–40 字，一行
  subtitle?: string;                  // 副標題，選填，1–20 字，一行，例「颱風天」「外婆的做法」「Coq au vin」
  body?: string;                      // 做法和心得，自由寫，最多 3,000 字，格式見〈內文格式〉
  cookedOn: LocalDate;                // 做菜的日期；預設是第一張照片的拍攝日期，沒有就是發佈那天；可以改
  status: 'draft' | 'published';
  visibility: Visibility;             // 預設讀 UserSettings.defaultVisibility
  distance?: Distance;                // 作者自己選的「跟原版差多少」（階段三）；不選就顯示 AI 的判斷
  wishId?: string;                    // 從哪一筆想做開始的（在想做按「我做了」）；草稿建立時記下，發佈時標記那筆想做
  notSameDishKey?: string;            // 草稿上回答「不是這道菜」的那道菜（我的菜的分組鍵）；只給發紀錄的畫面用
  photoRatio?: 'tall' | 'square' | 'wide';  // 整篇照片的比例：直 4:5、方 1:1、橫 4:3；沒選過的舊紀錄是空的
  publishedAt?: Instant;
  editedAt?: Instant;                 // 發佈後補寫文字的時間；補寫不算改版本
  purgedAt?: Instant;                 // 只剩族譜節點（墓碑），見〈刪除〉
}
```

- **發佈的條件**：有菜名、有版本、1–10 張照片（照片在另一張表，在發佈的資料庫函式 `publish_cook` 檢查）。
- **版本怎麼決定**：規則見 [02](02-features.md)〈發一筆紀錄〉的「是不是以前做過的那道菜」。比對在手機上做：自己做過的菜用「我的菜」的資料（字典菜名、最近一筆的菜名、版本）；很接近的比對用字典的名稱與別名，由 `dish_name_in_text` 找出菜名裡的字典菜名，再和自己做過的菜的字典菜名比。接上就送那個版本的 ID，沒接上就建立新的版本。重新打開草稿時，從草稿的 `versionId` 找回是哪道菜，不從菜名重算。
- **`photoRatio`**：有值時，發佈後的照片寬高比都要符合（誤差 2% 以內，給取整數用），由 `publish_cook` 與 `update_cook` 檢查；草稿期間照片檔還沒裁，不檢查。空的就不檢查，照舊的方式顯示。
- **`notSameDishKey`**：草稿上回答「不是這道菜」的那道菜，存「我的菜」的分組鍵（有 `dishId` 用它，沒有就用最早那個版本的 ID，見〈我的菜怎麼分組〉），重新打開草稿時不再問同一道。為什麼要另外存：沒回答和回答「不是」存下來都是一個新的版本，分不出來。只記最近一次，因為一次只問一道；之後分組鍵變了（AI 補上 `dishId`）可能會再問一次，可以接受。發佈後不再用，也不清掉。最多 64 字，不檢查是不是真的有這道菜（只有發紀錄的畫面讀它）。
- **`wishId`**：草稿從想做開始時記住那筆想做，發佈時資料庫依它把那筆想做的 `cookedCookId` 設成這筆。記在草稿上而不是由手機在發佈時傳，是因為草稿可能隔天才從草稿列表接回來，路由帶的資訊早就沒了。只能指向自己、沒刪除的想做；想做被真正刪除時欄位自動清空；丟棄草稿不影響想做。
- **草稿**一律只有作者看得到，不看 `visibility`；寫到一半自動存，沒傳完的照片暫存在手機。
- **`subtitle`** 只屬於這一筆，不影響版本：版本名稱（`Version.label`）是一直沿用的做法，`subtitle` 是菜名下面的一行，寫什麼都可以（場合、原文菜名、出處、口味）。不參加字典比對，原文菜名寫在這裡才不會干擾菜名的比對。空字串存成 `null`。
- **內文格式**：`body` 存純文字，是 Markdown 的一小部分：換行、空行分段、行首 `- ` 是列點、行首 `數字. ` 是編號、http／https 網址自動變連結、`[顯示文字](http／https 網址)` 是自訂文字的連結。保留給之後的寫法：`@[顯示名字](user:ID)`、`@[菜名](cook:ID)`（階段二）、`@[菜名](dish:ID)`、`#標籤`（階段三）；顯示名字只是寫入當時的備份，顯示時一律依 ID 重查（改名、封鎖、看不到都照可見範圍處理）。顯示端只認這些寫法，其他符號照原樣顯示，不轉成 HTML。長度上限算整段文字（含記號）。
- **`distance`** 給四級由小到大，作者選填。AI 的判斷另外存在 `CookDiff.aiDistance`，兩個不互相覆蓋。
- 「大家常改的地方」不用 `distance` 算（每個人的尺度不一樣），改用 `CookDiff` 整理出來的具體改動。

### CookSource — 參考了（血緣）

一筆紀錄參考了什麼。族譜、成長紀錄、「同一個祖先配在一起」都從這張表推算。

```ts
interface CookSource {
  id: string;
  cookId: string;
  kind: 'continue' | 'adopt' | 'ancestor' | 'uses';   // 接著做／收下的改法／外面的祖先／用了
  sourceCookId?: string;              // continue、adopt：朋友的哪一筆紀錄；uses：用了哪一批（新挑的只能是自己的；以前挑過的朋友紀錄照樣保留）
  ancestorId?: string;                // ancestor：哪一個祖先
  tryLaterId?: string;                // adopt：來自哪一筆「下次試試」（從「有用上嗎？」確認的）
  createdAt: Instant;
}
```

| 種類 | 一筆紀錄最多幾個 | 怎麼來 | 階段 |
|---|---|---|---|
| `ancestor` | 好幾個 | 想做來自網址時自動帶入，或按「＋ 貼參考連結」 | 一 |
| `uses` | 最多 5 個 | 按「＋ 用了我做的…」挑自己已經發佈的紀錄；發佈後也可以加或拿掉 | 一 |
| `continue` | 一個，而且只有版本的第一筆 | 在朋友的紀錄按「我也做了」、從來自朋友紀錄的想做寫、寫紀錄時按「＋ 接著朋友做的…」挑看得到的朋友紀錄，或「＋ 從想做挑…」挑了來自朋友紀錄的想做 | 二 |
| `adopt` | 好幾個 | 發紀錄時確認「有用上」某一筆下次試試（階段三）；或從朋友的紀錄按「我也做了」、卻接在自己已經有的版本後面時，朋友的那筆紀錄記成收下（階段二） | 二／三 |

- 朋友的紀錄（`continue`、`adopt`）只有草稿能加或拿掉（`adopt` 只會在發佈時產生），發佈後不能改，所以族譜是穩定的。參考連結發佈後也可以加或拿掉，因為不影響族譜。
- **從朋友的紀錄做，但自己已經有這道菜的版本**：接著做只有版本的第一筆會有，所以這時候朋友的那筆記成 `adopt`。如果作者選擇另開一個版本，就記成 `continue`。
- `continue`、`adopt` 的來源紀錄一定是別人的、而且比這一筆早發佈，所以族譜不會繞成圈。
- **`uses`（用了）不是血緣**：記的是「這次直接用了之前做好的那一批」，族譜、接著做、收下改法都不看它，所以不會讓族譜變成網。指向某一筆紀錄（那一批）而不是版本：同一批可以用在好幾道菜，做法之後改良了，舊的紀錄仍指向當時用的那一批。不分料理和半成品，任何一筆都可以被用。來源可以是自己的；要已經發佈、比這一筆早做（`cookedOn` 不晚於這一筆）、不是自己本身，同一筆不能重複，也不能繞成環（這一筆不能被自己用了的來源直接或間接用了回來，同一天做的兩筆不能互相用）；新挑的只能是自己的紀錄；以前挑過的朋友紀錄照樣保留與顯示，可以拿掉，不能再加新的。發佈後可以加或拿掉（和參考連結一樣）。來源被刪除或變墓碑時，顯示成「已刪除的紀錄」；看的人看不到來源時，照可見範圍顯示成「一位朋友做的…」或不顯示。

### Ancestor — 外面的祖先（階段一，全站共用）

一個有網址的外部來源。同一個鍵值只有一筆，大家共用。

```ts
interface Ancestor {
  id: string;
  key: string;                        // 統一鍵值，唯一，例 'youtube:dQw4w9WgXcQ'、'instagram:C1a2B3c'、'web:example.com/recipes/123'
  url: string;                        // 洗掉追蹤參數、轉址後的正式網址
  kind: 'video' | 'article' | 'post' | 'link';   // 依網址與網頁自己標的類型判斷，使用者不用選（見 02 D 節）
  title?: string;                     // 抓到的標題；抓不到時為空，請使用者填菜名
  thumbnailUrl?: string;              // 縮圖網址：平常是原始網址；原始網址會過期時（帶到期參數的 CDN 網址）是存在 link-thumbnails 的副本
  siteName?: string;                  // 來源名稱，例「YouTube」「愛料理」
  domain: string;                     // 抓不到卡片時顯示這個
  embeddable: boolean;                // YouTube 作者沒關嵌入時為 true：點縮圖才載入播放器
  fetchStatus: 'ok' | 'partial' | 'failed';
  fetchedAt: Instant;
  createdAt: Instant;
}
```

- 網址正規化與抓卡片的規則見 [02 D 節](02-features.md#d-外面的祖先)；由 `link` Edge Function 處理，前端不直接抓外部網頁。
- 只存標題、縮圖網址、來源與連結，不存全文。縮圖網址會過期的（Facebook、Instagram 等）另存一份縮圖，不然幾天後卡片就沒有圖。
- **誰能讀**：自己的紀錄或想做用到的、看得到的紀錄或想做用到的。不開放列出全部，因為整張表等於「大家貼過什麼」。
- 沒有網址的祖先（食譜書、餐廳、家傳）以後再加 `kind`，見〈之後可以擴充與檢討〉。

### Wish — 想做（階段一）

```ts
interface Wish extends UserEntity {
  title: string;                      // 菜名，必填，1–40 字；從朋友的紀錄或祖先來時自動帶入，抓不到時請使用者填
  note?: string;                      // 備註，只有自己看得到，最多 500 字，選填
  shareText?: string;                 // 動態的話：分享成動態時給朋友看的一段話，最多 500 字，選填；取消分享後保留，再分享時沿用
  dishId?: string;                    // 從一道菜的頁面收進來時直接有；從朋友的紀錄收進來的用來源版本的；其他照菜名比對字典（見下面〈想做的一道菜〉）
  sourceCookId?: string;              // 從朋友的哪一筆紀錄收進來（階段二）
  ancestorId?: string;                // 從哪個網址收進來
  sourceWishId?: string;              // 從朋友的哪一則想做按「我也想做」收進來（階段二）；那則刪除後清空
  sharedToFeed: boolean;              // 「同時分享到動態」，預設讀 UserSettings.shareWishByDefault（預設 true）
  cookedCookId?: string;              // 做出來了：從這則想做發佈的那一筆（階段二的「做出來了」）
  doneAt?: Instant;                   // 「先標成做過了」的時間；還沒寫紀錄也算做過了。之後寫出來時 cookedCookId 補上，doneAt 保留
}
```

- **做過了** = `cookedCookId` 或 `doneAt` 有值。寫紀錄時挑了這則想做（`Cook.wishId`），發佈時資料庫補上 `cookedCookId`。
- 不需要照片；只顯示收進來的日期，不顯示放了多久，也不提醒還沒做。
- 分享出去的想做會有一筆 `Post`，可以按反應、留言（階段二）。沒分享的永遠只有自己看得到，也不通知來源紀錄的作者。
- **備註與動態的話分開**：`note` 永遠只有本人讀得到；朋友看到的是 `shareText`。所以想做這張表只有本人能讀，朋友經資料庫函式拿動態需要的欄位（菜名、動態的話、祖先、做出來的紀錄），不經過 `note`。
- 想做的場地是想做的人自己：看得到的是他的朋友。
- **想做的一道菜**：從一道菜的頁面收進來的就是那一道。從朋友的紀錄收進來的，來源版本有一道菜就用它；沒有的話照菜名比對，之後來源版本有了一道菜時改成跟著它。其他（網址、自己打的、朋友的想做）照菜名比對：規則和紀錄發佈時一樣（完全相同，再來是結尾，見 16 `private.match_dish_suffix`），只用程式、不叫 AI，因為想做只有菜名，AI 幫不上太多。想做建立後菜名不能改，所以只在建立時算；字典更新時，照菜名比對的想做重算一次（字典拆細時跟著變準）。
- **「也想做」「做過」的同一道菜**：先看來源再看菜名，規則見 [02 C 節](02-features.md)〈同一道菜怎麼判斷〉，**不看 `dishId`**；比對用的資料在 `private.match_items`（見 [16](16-backend-implementation.md)）。按鈕的「已在想做」只看來源有沒有相同（同一道菜有很多種做法，來源不同仍可再收一則）。「也想做」只算已分享的；名單由資料庫函式照可見範圍與身分規則回傳，不經過 `note`。

### WishCollection、WishCollectionItem — 想做的清單（階段二）

```ts
interface WishCollection extends UserEntity {
  name: string;                       // 清單名稱，1–20 字；同一個人沒刪除的清單不能同名（去掉前後空白後比）
}

interface WishCollectionItem {
  collectionId: string;
  wishId: string;
  userId: string;                     // 清單與想做的主人（兩邊一定是同一個人），RLS 用
  createdAt: Instant;                 // 加進來的時間
}
```

- 自己建的分組，像播放清單：一則想做可以在好幾個清單裡，所以用多對多的表，不在 `Wish` 上加欄位。
- 名字叫 collection，不叫 list：「想做清單」已經是整個想做分頁（例如 `wish_list_social`），避免混在一起。介面上叫「清單」。
- 只有本人讀寫。以後要給朋友看時，在 `WishCollection` 加一個預設 `private` 的 `visibility`，現在不先加。
- 清單裡的順序和想做頁相同（想做的 `createdAt` 新的在前），不另外存排序；清單照「`createdAt` 與清單裡最後加入時間（`WishCollectionItem.createdAt`）較新的那個」排，新的在前；封面照加入時間排，新的在前。
- 封面與數量都在查詢時算，不存衍生欄位；刪除的想做不算，也不顯示。
- `deletedAt` 只為了刪除後提示上的「復原」，不進「最近刪除」。

### TryLater — 下次試試（階段三）

```ts
interface TryLater extends UserEntity {
  sourceCookId: string;               // 想試哪一筆紀錄的改法
  changeKey?: string;                 // 想試的是哪一個改動，例 'less:sugar'；從版本比較的差異標籤按的才有，空的代表整筆
  label?: string;                     // 那個改動的短說法，例「少糖」；按下去當下抄過來，之後比較重算也不變
  versionId?: string;                 // 記在自己哪個版本旁邊；還沒做過這道菜時為空
  dishId?: string;                    // 衍生：來源版本的一道菜，下次發紀錄時用來找出該問的下次試試
  status: 'open' | 'adopted' | 'dismissed';
  adoptedCookId?: string;             // 收下了：哪一筆紀錄用上了
}
```

- 下次發同一道菜的紀錄時（同一個版本，或同一個 `dishId`），App 依序問「有用上嗎？」。確認了就建立 `CookSource`（`adopt`），這一筆改成 `adopted`。
- 顯示「你上次想試小明的少糖」的「少糖」：從差異標籤按的用 `label`；按整筆的用來源紀錄的 `CookDiff`，還沒整理出來時只顯示對方的名字和菜名。
- 同一筆紀錄可以有好幾個下次試試（不同的改動），同一個改動只有一筆進行中。

### Post — 動態（階段二）

每一筆發佈的紀錄、每一則分享出去的想做、每一位用邀請連結加入的新朋友、每個月的時節卡，各有一筆 `Post`。留言、反應、通知都指向它（時節卡除外，它沒有留言與反應）。

```ts
interface Post {
  id: string;                         // 和本體的 ID 相同（紀錄或想做的 ID；歡迎卡片是新朋友的使用者 ID）
  kind: 'cook' | 'wish' | 'member_joined' | 'seasonal';   // member_joined：歡迎新朋友；seasonal：時節卡；以後多一種動態就多一個值
  authorId?: string;                  // 作者；歡迎卡片是新朋友；時節卡沒有；刪除帳號後為空
  venueUserId?: string;               // 場地：紀錄讀版本的 venueUserId；想做就是作者自己；歡迎卡片是邀請者；時節卡沒有
  visibility: Visibility;             // 紀錄改成只有自己、想做取消分享時改成 private；留言與反應保留，但別人看不到
  dishId?: string;                    // 搜尋、動態的彙整卡片用
  publishedAt: Instant;               // 動態依它排列
  deletedAt?: Instant;                // 跟著本體軟刪除
}
```

- `Post` 上的欄位都是從本體抄過來的（見〈衍生欄位〉），App 不能直接寫：紀錄、版本、想做的觸發器在同一個交易裡建立、更新、刪除 `Post`（發佈時建立；改可見範圍、刪除、復原、版本的場地或一道菜改變時跟著改；墓碑與真正刪除時連同留言、反應、通知一起刪）。
- 看不看得到一則 `Post` 不讀它自己的欄位，而是回頭問本體（紀錄照 `can_view_cook`，想做讀 `Wish`），所以封鎖、解除好友不必搬資料。
- **歡迎卡片**（`member_joined`）沒有本體：`complete_google_signup` 在新朋友和邀請者成為好友時建立（邀請者沒有要成為好友時不建），`visibility = 'friends'`，`publishedAt` 是加入的時間。看得到的人：新朋友、邀請者、邀請者的朋友（和新朋友或邀請者有封鎖的除外）。新朋友可以拿掉（整筆刪除，連同留言、反應、通知）；新朋友刪除帳號時一起刪除。之後兩人解除好友，卡片照樣留著。
- **時節卡**（`seasonal`）沒有作者與場地：每月 1 號發佈時由 `private.publish_seasonal_card` 建立，`id` 等於 `SeasonalCard.id`，`visibility = 'friends'`（不使用），`publishedAt` 是發佈時間。每一位啟用中的使用者都看得到，包括發佈之後才加入的；動態只放加入的那個月起的（02 G〈時節卡〉），是挑選，不是權限。只用來看，不能留言、按反應：資料庫在寫入時擋下，讀取的規則沒有例外。它仍然是一筆 `Post`，才能和其他動態一起排序、分頁。不刪除。
- 「做出來了」不是新的 `Post`：想做的 `Post` 透過 `Wish.cookedCookId` 接上新的紀錄。
- 「接著做」「收下了誰的改法」也不是另外的 `Post`：它們是紀錄的 `Post`，畫面依 `CookSource` 顯示成不同的樣子。
- 動態的排序（階段二）先用程式的規則在查詢時算，不存分數，見 [03](03-ai-design.md#排序與挑時機程式的規則)。

### SeasonalCard — 時節卡（試用期）

每個月一張，所有人共用。內頁的其他內容不存在這裡：這個月的日子讀 `CalendarDay`，節氣節日的說明與當季食材讀字典的 `TaiwanCalendar`。

```ts
interface SeasonalCard {
  id: string;
  year: number;                       // 台灣的年月；(year, month) 不重複
  month: number;
  status: 'draft' | 'published';
  source: 'ai' | 'template';          // AI 寫的，或程式照固定句型排的（AI 兩次都沒通過檢查、背景工作失敗時）
  title: string;                      // 最多 20 字
  body: string;                       // 卡片上的短文（含開頭的問候語），最多 200 字
  editedAt?: Instant;                 // 管理員最後一次改文字的時間
  publishedAt?: Instant;
}
```

- 草稿每月 25 號由背景工作建立；1 號 08:00 發佈，同時建立 `Post`、送推播。那時還沒有草稿，就先用程式版本建一張再發佈。
- 一般使用者只讀得到已發佈的；草稿只有管理員在後台看得到。管理員在發佈前後都可以改標題與短文，發佈後改了不再推播。

### SeasonalLink — 食材的延伸閱讀（試用期）

某年某月、某一樣當季食材的一篇文章。一樣食材一個月最多顯示 3 篇。

```ts
interface SeasonalLink {
  id: string;
  year: number;                       // 台灣的年月，和 SeasonalCard 相同；草稿還沒建立時就會先有
  month: number;
  itemName: string;                   // SeasonalItem.name；同一個月裡名稱不重複
  url: string;                        // https；(year, month, itemName, url) 不重複
  title: string;                      // 文章自己的標題
  source: string;                     // 網站代碼：'agriharvest'、'newsmarket'…
  publishedMonth?: string;            // '2026-03'；讀不到就是空的
  position: number;                   // 顯示的順序
  hiddenAt?: Instant;                 // 管理員拿掉的時間；放回來就清空。同一個網址的每一列一起改
}
```

- 只存標題與網址，不存文章的內文、摘要、圖片。
- 一般使用者只從已發佈的那個月讀得到，拿掉的不回傳。

### CookDiff — 整理過的差異（階段一整理、階段三使用）

AI 在背後把一筆紀錄「改了什麼」整理成標準化的差異。整理的方法見 [03](03-ai-design.md)。

```ts
interface CookDiff {
  cookId: string;                     // 主鍵，一筆紀錄一份
  comparedToCookIds: string[];        // 這次跟哪幾筆比：接著做的、收下的、同一個版本標星的那筆；空的代表只依作者自己寫的
  data: {                             // jsonb，pg_jsonschema 檢查
    schemaVersion: 1;
    changes: Change[];
  };
  aiDistance?: Distance;              // AI 判斷的改多少；作者沒選 distance 時才顯示
  model: string;
  computedAt: Instant;
  stale: boolean;                     // 發佈後補寫文字、或比較的對象改變時標記，背景重新整理
}

interface Change {
  op: 'add' | 'remove' | 'replace' | 'more' | 'less' | 'technique' | 'equipment' | 'other';
  ingredientId?: string;              // 對應食材字典；對不到時為空，只留 label
  replacesIngredientId?: string;      // replace：換掉哪一樣
  techniqueId?: string;               // 對應手法字典
  equipmentTypeId?: string;           // 對應廚具字典，例「用氣炸鍋」
  label: string;                      // 短的說法，例「少糖」「加蛋」
}
```

- **誰能讀**：看得到這筆紀錄的人（畫面上只顯示成「少糖」這類整理過的標籤，不是 AI 在說話）。只由 `background-jobs` 寫入。
- 只放字典的 ID 與很短的標籤，不放原文。

### DishChangeStat — 大家常改的地方（階段三）

```ts
interface DishChangeStat {
  dishId: string;
  changeKey: string;                  // 例 'less:sugar'、'add:egg'、'equipment:air-fryer'；由 Change 的 op 加字典 ID 組成
  userCount: number;                  // 有幾個不同的人這樣改過（整個 App 的版本都算）
  updatedAt: Instant;
}
```

- 由每日排程從 `CookDiff` 匯總，只算字典 ID 組得出來的改動（對不到字典的不算）。
- 少於 `AppConfig.commonChangeMinUsers`（預設 3）個人的改動不產生，避免從一個圈外人的改法反推是誰。
- 登入的人都能讀；不存任何人的 ID、名字或內容。

### VersionComparison — 版本之間的比較（階段三）

同一道菜的兩個版本差在哪。看朋友的紀錄時，如果你也有這道菜，顯示「比你少糖」「多加了蛋」；自己的兩個版本（例：平常版和快速版）也能比。AI 在背景事先算好（見 [03](03-ai-design.md#比較兩個版本compare_versions)），使用者不用等。

```ts
interface VersionComparison {
  id: string;
  versionAId: string;                 // 兩個版本的 ID 排序後存（A < B），一組只有一筆
  versionBId: string;
  cookAId: string;                    // 各自用哪一筆比：標星的那一筆，沒有星就用最近一筆
  cookBId: string;
  status: 'ok' | 'not_enough_text' | 'pending';   // not_enough_text：任一邊只有照片、沒寫做法，不硬比
  data?: {                            // jsonb，pg_jsonschema 檢查
    schemaVersion: 1;
    changes: Change[];                // 從 A 到 B 改了什麼；B 的主人看時由程式把方向反過來（加↔拿掉、多↔少）
  };
  model?: string;
  computedAt?: Instant;
  stale: boolean;                     // 任一邊換了標星、發了新的一筆、補寫了比較用的那一筆時標記，背景重算
}
```

- **哪些版本會比**：同一道菜（`dishId` 相同，或是自己同一組的版本）而且兩個版本的主人是好友，或是同一個人。
- **誰看得到**：兩個版本的主人；兩人不再是好友、或封鎖了彼此時就看不到，每日排程把這些資料列刪掉。
- 畫面只顯示差異標籤，加上「看兩份完整做法」（直接讀兩筆紀錄，並排顯示）。圈外或匿名的版本不比，只會進「大家常改的地方」。
- 一道菜的頁面上任選兩個版本比較，組合太多、沒辦法事先算，之後再設計（見〈之後可以擴充與檢討〉）。

### Comment — 留言（階段二）

```ts
interface Comment {
  id: string;
  postId: string;
  userId?: string;                    // 刪除帳號後為空，顯示「一位使用者」
  parentCommentId?: string;           // 回覆哪一則留言；只有一層
  text: string;                       // 最多 500 字
  createdAt: Instant;
  deletedAt?: Instant;
  deletedBy?: 'commenter' | 'post_author' | 'admin';   // 留言的人刪自己的；動態的作者刪自己動態底下任何人的
}
```

- 被刪的留言如果有回覆，顯示「這則留言已刪除」並保留回覆。
- 朋友的朋友在同一個場地裡也能留言（見〈可見範圍〉）。

### Reaction — 料理反應（階段二）

```ts
interface Reaction {
  id: string;
  userId: string;
  postId: string;                     // 紀錄和想做都能按
  kind: ReactionKind;                 // 料理反應的英文代碼（清單見 02 J 節）；text＋CHECK，只加不刪
  createdAt: Instant;
}
```

- 每人對每則動態，每種反應最多一個；不同反應可以同時按。
- 一直顯示的反應：紀錄是 `yummy` 😋，想做是 `drooling` 🤤（還沒煮出來，說好好吃不對），歡迎卡片是 `cheers` 🍻。
- 反應列顯示「N 人按了」（人數，不是反應數）。點開的名單由資料庫函式 `post_reactors` 照身分規則回傳：好友與朋友的朋友顯示暱稱與頭像，更遠的人只標成匿名，不回傳 `userId`；和看的人互相封鎖的人不出現。

### CommentReaction — 留言的愛心（階段二）

```ts
interface CommentReaction {
  id: string;
  userId: string;
  commentId: string;                  // 留言和回覆都能按；留言真正刪除時一起刪
  kind: 'heart';                      // 目前只有愛心；text＋CHECK，之後要加種類只放寬檢查
  createdAt: Instant;
}
```

- 每人對每則留言最多按一次。
- 和料理反應分開一張表：動態的反應計數、`post_social` 與既有的權限測試都不受影響，權限也只看「看不看得到那則留言」。
- 留言被刪（`deletedAt` 有值）後，它的愛心不再顯示、也不能再按；資料留著，跟著留言真正刪除時一起刪。
- 動態卡片上的留言預覽用愛心數挑「最多人按的一則」（見 02 G 節〈卡片上的留言〉）。

### Photo — 照片（階段一）

```ts
interface Photo extends UserEntity {  // 照片只記錄自己屬於誰；上層資料不存照片 ID
  ownerType: 'cook' | 'avatar';
  ownerId: string;                    // 紀錄的 ID；大頭貼是使用者的 ID
  sortOrder: number;                  // 0 起算；0 就是代表照，不另外存封面
  caption?: string;                   // 標註，選填，最多 20 字，例「備料」「完成」
  storagePath: string;                // 長邊 1600px（草稿最多 3200px，大頭貼只有 400px），已壓縮成 WebP；上傳完成才建立這筆資料
  feedPath?: string;                  // 長邊 1080px，點開看大圖用
  thumbPath?: string;                 // 長邊 400px，動態與列表用
  width: number;
  height: number;
  takenAt?: Instant;                  // 轉檔前讀出的拍攝時間；EXIF（含 GPS）重新編碼時拿掉
  edit?: {                            // 草稿還沒套用的編輯；沒編輯過是空的，已發佈的紀錄一律是空的
    schemaVersion: 1;
    filter: 'original' | 'auto' | 'bright' | 'fresh' | 'warm' | 'rich';  // 原圖、自動、明亮、清爽、暖色、濃郁
    strength: number;                 // 0–100 的整數，只調風格的濃淡；選原圖、自動時也留著
    crop?: {                          // 露出的部位；沒有就是置中、不放大。比例在 Cook.photoRatio
      cx: number; cy: number;         // 框的中心在照片上的位置，0–1
      zoom: number;                   // 1–2；1 是框能放的最大範圍
    };
  };
}
```

- 一筆紀錄 1–10 張（`AppConfig.maxPhotosPerCook`），由照片表的觸發器檢查，先鎖住那筆紀錄，同時送出也不會超過。
- 照片資料列直接刪除（沒有 `deletedAt`），檔案由排程清掉；紀錄真正刪除時，資料庫觸發器把它的照片資料列一起刪。
- 紀錄的照片一律經 `save_cook`（草稿）與 `update_cook`（發佈後編輯）的 `p_photos` 建立與排序；大頭貼經 `set_avatar` 換新，每人最多一張，舊的資料列一起刪除。
- **草稿的照片存得比較大**：草稿的 `storagePath` 長邊最多 3200px，`width`、`height` 是那張的尺寸；已發佈的紀錄長邊一律不超過 1600px，由 `publish_cook` 與 `update_cook` 檢查（為什麼見 [04 ADR-06](04-architecture.md)）。
- **編輯照片**（調色、裁切）：草稿的照片檔不變，只存 `edit`（`jsonb`，寫入時檢查格式）。發佈時由手機套用、輸出成新的照片（新的 ID 與檔案，`sortOrder`、`caption`、`takenAt` 照抄，`width`、`height` 是裁切後的尺寸，`edit` 是空的），原本的那張刪掉資料列。發佈後不記錄用過哪個濾鏡（見 [04 ADR-06](04-architecture.md)）。
- 誰能讀：看得到那筆紀錄的人；大頭貼見 `UserIdentity`。

### UserIdentity — 公開身分（階段一）

暱稱、頭像與自我介紹只存在這裡。好友、族譜、通知、動態要顯示名字時都讀這一份。

```ts
interface UserIdentity {
  userId: string;
  displayName: string;                // 暱稱，1–20 字
  bio?: string;                       // 一句自我介紹，最多 100 字
  updatedAt: Instant;
}
```

- 頭像是一張 `Photo`（`ownerType: 'avatar'`）。
- 註冊時 `displayName` 先取 Google 帳號的名字（超過 20 字截斷，沒有才用「我」），頭像由後端下載 Google 的大頭貼、轉 WebP 後建立 `Photo`；只在註冊時做一次，之後不再跟 Google 同步。
- **誰能讀**：本人、好友、朋友的朋友（族譜裡顯示名字的範圍）、同一個場地裡留言的人。被封鎖的雙方互相讀不到。實際判斷寫在資料庫函式（見 16）。

### UserSettings — 使用者設定（階段一，只有本人能讀）

```ts
interface UserSettings extends UserEntity {
  timezone: string;                   // IANA 時區，例 'Asia/Taipei'；註冊時取手機的時區，可以改。做菜的日期、「今天」都以它判斷，所以住國外的人照當地的日期
  defaultVisibility: Visibility;      // 發紀錄的預設，預設 'friends'
  feedOrder: 'related' | 'time';      // 動態的排序：照時間（預設）／跟我有關的先
  suggestMe: boolean;                 // 讓朋友的朋友在「可能認識的人」找到我，也能直接送好友邀請給我；預設 true。關掉時，好友代號照樣可以加我
  showSuggestions: boolean;           // 顯示「可能認識的人」給我（好友區塊的清單、歡迎卡片上的「加好友」）；預設 true
  shareWishByDefault: boolean;        // 收進想做時「同時分享到動態」的預設，預設 true
  notify: Partial<Record<NotificationType | 'seasonal_card', boolean>>;   // 每一類通知的開關，以及每月時節卡的推播（seasonal_card，不是通知）；沒設定的預設開啟；jsonb，帶 schemaVersion
  analyticsOptOut: boolean;           // 不參與使用統計，預設 false
  onboarding: {                       // 新手引導進度（見 12），中途離開可以接著做
    completedSteps: string[];
    completedAt?: Instant;
  };
  seenHints: string[];                // 看過的一次性說明，例 'first_publish_visibility'
  inviteCard: {                       // 動態的邀請朋友卡片（02 G〈邀請朋友卡片的時機〉）；jsonb，帶 schemaVersion；只經 invite_card、close_invite_card 改
    appearances: number;              // 出現過幾次（內部用，不顯示），到 3 就不再出現
    shownAt?: Instant;                // 這一次出現的時間；有值代表正在顯示，7 天後算自己收起
    closedAt?: Instant;               // 上一次收起的時間，下一次至少隔 30 天
  };
  suggestionCard: {                   // 動態的「這些人你也認識嗎？」（02 G）；欄位同 inviteCard；jsonb，帶 schemaVersion；只經 show_suggestion_card、close_suggestion_card 改
    appearances: number;
    shownAt?: Instant;
    closedAt?: Instant;
  };
  suggestionsSeenAt?: Instant;        // 「我和朋友」的紅點：可能認識的人看到哪裡（02 I〈「我和朋友」的紅點〉）；空的代表還沒看過。只能經 mark_suggestions_seen 設成 now()
  promptCards: {                      // 動態的安裝與通知提醒卡片（02 G）；jsonb，帶 schemaVersion；只經 prompt_card、show_prompt_card、close_prompt_card 改
    opens?: number;                   // 沒安裝時打開過幾次（相隔 30 分鐘以上算一次），數到 3 就不再加
    openedAt?: Instant;
    install?: PromptCardState;        // { appearances: 0–2; shownAt?; closedAt? }
    push?: PromptCardState;
  };
  notificationsSeenAt?: Instant;      // 最後看通知頁的時間（階段二）；鈴鐺的圓點 = 有還沒讀、而且比這個時間新的通知。只能經 mark_notifications_seen 設成 now()，不開放直接改
  feedRecapSeenAt?: Instant;          // 動態的近況卡片「看到哪裡」（02 G〈近況卡片〉）；只算比這個時間新的朋友紀錄，空的代表還沒記過。只能經 mark_feed_recap_seen 改
  feedSeenAt?: Instant;               // 新動態紅點「看到哪裡」（02 G〈新動態紅點〉）：看過的最新朋友動態的發佈時間；空的代表還沒記過。只能經 mark_feed_seen 往新的改
  feedSeenPostId?: string;            // 同一個位置的貼文 ID：和 feedSeenAt 一起比，順序和 feed_page 的游標相同
}
```

外觀（跟著手機／淺色／深色）不在這裡：它存在這支手機的瀏覽器，打開 App 時立刻套用、不會閃一下，各裝置可以不同。

### 好友與封鎖（階段二）

```ts
interface Friendship {                // 雙向好友，一組好友只存一筆
  id: string;
  userLowId: string;                  // 兩人 ID 排序後存，避免重複
  userHighId: string;
  status: 'pending' | 'accepted';     // 點邀請連結註冊的直接是 accepted
  requestedBy: string;
  via: 'invite' | 'friend_code' | 'suggestion';   // 怎麼成為好友的；suggestion：直接送給朋友的朋友（可能認識的人、歡迎卡片、個人小卡）
  createdAt: Instant;
  acceptedAt?: Instant;
}

interface FriendPreference {          // 單方面的設定，對方看不到
  userId: string;
  friendId: string;
  muteFeed: boolean;                  // 不看動態：仍是好友，只是不出現在我的動態
  muteLookInvites: boolean;           // 不收他的「請你來看」：他發佈時勾了我也不通知；預設 false
}

interface Block {
  userId: string;                     // 封鎖的人
  blockedUserId: string;
  createdAt: Instant;
}
```

- **封鎖**時同時刪除兩人的好友關係（含還沒接受的）；之後對方不能再加好友。被封鎖的人不會收到通知。
- **移除好友**直接刪除那一筆，不通知對方；看得到什麼由可見範圍的函式重新判斷，不用另外處理資料。
- 好友代號存在獨立的 `FriendCode`，只有本人讀得到自己的那一列，朋友、陌生人、後台都讀不到；別人只能經查詢函式用完整的代號找到人，不能列出或比對相近的代號。

```ts
interface FriendCode {               // 好友代號，每人一組
  userId: string;
  code: string;                       // 6 碼，字元 ABCDEFGHJKMNPQRSTUVWXYZ23456789，存大寫、全站不重複；註冊時產生，重新產生時換新的、舊的立刻失效
  createdAt: Instant;
  updatedAt: Instant;
}

interface FriendCodeLookup {          // 查代號的紀錄，只用來限速；不存查的代號
  userId: string;
  createdAt: Instant;
}
```

代號只能送出好友邀請，對方還要確認，所以不另外雜湊。查詢限速：每人每小時 20 次，超過的先擋下；紀錄只留一天。

```ts
interface FriendSuggestionDismissal { // 「可能認識的人」按了 ×：之後不再列出這個人
  userId: string;
  dismissedUserId: string;
  createdAt: Instant;
}

interface FriendRequestDecline {      // 對方刪除了我直接送的好友邀請
  requesterId: string;
  targetId: string;
  declinedAt: Instant;                // 30 天內同一條路再送不通知對方；也不再出現在對方給我的「可能認識的人」
}

interface FriendRequestWaiting {      // 已經沒有真的在等，但送的人那邊要繼續顯示「等待回覆」
  requesterId: string;
  targetId: string;
  requestedAt: Instant;               // 排序用
  expiresAt: Instant;                 // 被刪除（或靜默沒建立）後 30 天
}
```

- 這三張 App 都不直接讀，寫入與判斷都在函式裡，所以沒有人會知道自己被按了 × 或被刪除邀請。
- `FriendRequestWaiting` 和 `FriendRequestDecline` 分開：前者只管送的人看到什麼，任何來源的邀請被刪除都寫；後者管能不能再送，只有直接送的邀請被刪除才寫。
- 「可能認識的人」不存結果，每次查詢時從好友關係算：朋友的朋友（好友不到 5 位時**至少 1 位共同好友**，滿 5 位**至少 2 位**；停用的好友不算），扣掉已經是好友、有還沒確認的邀請、有封鎖、按過 ×、30 天內被拒絕過、還沒完成註冊或停用、關掉 `suggestMe` 的人；查詢的人自己關掉 `showSuggestions` 時回空。直接送好友邀請（`send_friend_request`）只要求至少 1 位共同好友，對方關掉 `suggestMe` 時什麼都不做。

### CookLookInvite — 請朋友來看（階段二）

```ts
interface CookLookInvite {            // 發佈時私下請朋友來看（02 K〈請朋友來看〉）
  cookId: string;                     // 連動刪除
  inviteeId: string;                  // 被請的好友；帳號刪除時連動刪除
  createdAt: Instant;
  notifiedAt?: Instant;               // 發佈時有送出通知才有值；沒送（不是好友、封鎖、看不到、對方關了）就是空的
}
```

- 主鍵 `(cookId, inviteeId)`。草稿時跟著 `save_cook` 存完整的清單，發佈後不能改。
- 請的人讀得到自己紀錄的；被請的人只讀得到 `notifiedAt` 有值、而且是自己的那幾列（動態卡片的「請你來看」用）。其他人都讀不到。

### Notification — 通知（階段二）

```ts
type NotificationType =
  | 'wish_your_cook'                  // 小明想做你的紅燒肉（只有分享出去的想做）
  | 'continued_your_cook'             // 小明做了你的紅燒肉（接著做）
  | 'comment'                         // 阿傑在你的紅燒肉留言
  | 'comment_reply'                   // 回覆了你的留言
  | 'thread_reply'                    // 也回覆了你回覆過的那一則留言（和留言同一類開關，沒有自己的設定欄位）
  | 'reaction'                        // 阿傑對你的紅燒肉按了 😋 🥰（反應種類不存在通知裡，顯示與推播時讀現在的反應）
  | 'comment_reaction'                // 阿傑對你在紅燒肉的留言按了 ❤️（只進通知中心、不推播；和留言同一類開關）
  | 'invitee_joined'                  // 小華加入了，你們已經是好友
  | 'friend_request'                  // 阿哲想加你好友
  | 'look_invite'                     // 阿美做了紅燒肉，請你來看看（朋友發佈時勾了你；不合併）
  | 'first_share'                     // 阿美第一次分享料理：紅燒肉（一個人一輩子一次；不合併）
  | 'join_request'                    // 有人想加入煮啥（公開頁的訪客，沒有動作的人；不寫對方填的名字；點了去加好友頁）
  | 'feedback_reply'                  // 煮啥回覆了你的回報（沒有動作的人；不能關）
  | 'system_alert'                    // 只給系統管理員：每天的健康檢查發現狀況（沒有動作的人；不能關；點了去後台總覽）
  | 'seasonal_draft'                  // 只給系統管理員：下個月的時節卡草稿好了（用了程式版本時文案註明；沒有動作的人；不能關；點了去後台的時節卡）
  | 'try_later_your_cook'             // 阿美想試你的改法（階段三）
  | 'adopted_your_cook';              // 阿美試了你的少糖，做出來了（階段三）

interface Notification {
  id: string;
  userId: string;                     // 收通知的人
  type: NotificationType;
  actorIds: string[];                 // 最近的幾位，最多 3 位；合併時更新（feedback_reply 是空的）
  actorCount: number;                 // 合併了幾位不同的人
  itemCount: number;                  // 合併了幾則（留言）
  postId?: string;                    // 和哪一則動態有關（continued、adopted 是你被接著做的那一筆）
  targetCookId?: string;              // 點了去哪一筆紀錄：continued、adopted 是朋友新做的那一筆；其他類型沒有，照 postId 走
  feedbackId?: string;                // 只有 feedback_reply：點了去「你的回報」頁
  alertCodes?: string[];              // 只有 system_alert：狀況代號（見 16 九〈健康檢查〉），itemCount 是狀況數
  seasonalCardId?: string;            // 只有 seasonal_draft：哪一張草稿
  createdAt: Instant;
  updatedAt: Instant;                 // 合併時更新，通知中心依它排列
  readAt?: Instant;
  pushDueAt?: Instant;                // 只有反應通知：預計幾點推播；有值代表還在等，送出（或過期）後清空。手機讀得到自己的，但不能改
}
```

- **合併**：同一位收件人、同一則動態的 `comment`（`reaction` 也一樣），在第一則的 `AppConfig.notificationMergeMinutes`（預設 10 分鐘）內、還沒讀過的，合併進同一筆通知，不另外排隊。
- 只送和「你的菜」直接相關的人的互動；動作的人和收件人封鎖了彼此、或收件人關掉了那一類時不建立。
- 只有本人能讀；通知不含任何內容文字，畫面顯示時再讀動態。

### ShareLink — 公開分享頁

```ts
interface ShareLink extends UserEntity {
  cookId: string;                     // 同一筆紀錄最多一條沒撤銷的
  token: string;                      // 公開網址用，不可猜測；撤銷後不再使用，重新公開產生新的一列
  ogImageId?: string;                 // 預覽圖的 ID；空的代表用全站預設的分享圖
  revokedAt?: Instant;                // 停止公開（作者按的，或紀錄改成只有自己、刪除時自動）
}
```

- 不存快照：公開頁讀現在的紀錄（04 ADR-07）。
- 停用的帳號不用改這張表，讀的時候判斷。

### JoinRequest — 想加入

```ts
interface JoinRequest {
  id: string;
  ownerUserId: string;                // 公開頁的作者，只有他讀得到
  cookId?: string;                    // 從哪一筆來；紀錄永久刪除後是空的
  name: string;                       // 對方自己填的，1–20 字，沒有驗證過
  status: 'pending' | 'invited' | 'dismissed';
  inviteId?: string;                  // 產生的邀請，「給阿明・還沒有人用」從這裡來
  createdAt: Instant;                 // 30 天後刪除，不管處理了沒
}
```

- 同一位作者、同一個名字（去掉前後空白）只有一個 `pending`。
- 限速用的來源雜湊另外存在只有後端讀得到的表，一天後刪除，不和名字放在一起。

---

## 字典（全站共用，唯讀）

隨 App 版本發佈的靜態檔，部署時也匯入資料庫的唯讀表（`dict_*`）。內容與格式見 [07](07-equipment-techniques.md)。一道菜的字典匯入 `dishes`（見上方 `Dish`）。

食材、手法、廚具字典只有一個用途：讓 AI 整理差異、比較版本時有固定的詞彙可以對（`Change.ingredientId` 等），「大家常改的地方」才能跨人匯總。台灣的日曆（`TaiwanCalendar`）也是隨 App 發佈的字典檔，給時節卡的內頁與 AI 用，內容的整理方式見 [07 第四節](07-equipment-techniques.md#四台灣的日曆)。

```ts
interface Ingredient {
  id: string;                         // 'soy-sauce'
  name: string;
  aliases: string[];                  // ['生抽', '薄鹽醬油']
  family: string;                     // 'soy-sauce-family'，匯總時可以往上歸類
  category: IngredientCategory;       // vegetable | meat | seafood | seasoning | ...
  seasonMonths?: number[];            // 台灣的當季月份（階段四的食曆用）
  deprecated?: boolean;
  replacedBy?: string;
}

interface Technique {
  id: string;                         // 'pan-fry'、'steam'、'air-fry'
  name: string;
  aliases: string[];
  group: 'heat' | 'no-heat' | 'time-temp';
  deprecated?: boolean;
  replacedBy?: string;
}

interface EquipmentType {
  id: string;                         // 'rice-cooker'、'air-fryer'
  name: string;
  aliases: string[];                  // ['大同電鍋']
  category: 'heat-source' | 'cookware' | 'appliance' | 'blending' | 'knife-prep' | 'special' | 'measuring' | 'baking';
  deprecated?: boolean;
  replacedBy?: string;
}

interface TaiwanCalendar {            // 台灣的日曆，只有一份（時節卡用；階段四的食曆也用）
  schemaVersion: 1;
  greetings: string[];                // 時節卡短文開頭的問候語，12 句，照 1 月到 12 月，每句最多 40 字
  seasons: { key: 'spring' | 'summer' | 'autumn' | 'winter'; months: number[] }[];   // 台灣 3–5 月是春
  holidays: Holiday[];                // 24 節氣與 13 個節日；清明、冬至既是節氣也是節日，只放節氣一筆
  items: SeasonalItem[];              // 當季食材，每個月 8～12 樣
}

interface Holiday {
  id: string;                         // 'dongzhi'、'mid-autumn'、'lunar-new-year'
  name: string;                       // '冬至'
  date:                               // 規則；落在哪一天由 CalendarDay 算
    | { type: 'fixed'; month: number; day: number }       // 跨年、父親節
    | { type: 'nth_weekday'; month: number; weekday: number; n: number }   // 母親節：5 月第 2 個星期日
    | { type: 'lunar'; month: number; day: number; offsetDays?: number }   // 端午、中秋；除夕是正月初一、offsetDays: -1（臘月有時 29 天、有時 30 天）
    | { type: 'solar_term'; term: string };               // 冬至、清明
  summary: string;                    // 一段說明：意義、習俗（人寫重點、AI 潤過、人審過）
  dishIds: string[];                  // 應景菜：湯圓、粽子、月餅、烤肉；內頁只顯示名字
}

interface SeasonalItem {
  name: string;                       // 台灣的說法：高麗菜、空心菜
  group: 'vegetable' | 'fruit' | 'seafood';
  months: number[];                   // 當季的月份，可以跨年：[12, 1, 2]
  origin?: string;                    // 產地：宜蘭三星、屏東
  note: string;                       // 這時候好吃在哪，一句
  ingredientId?: string;              // 對得到食材字典時填
}
```

```ts
interface IngredientGuide {           // 當季食材的介紹，時節卡的抽屜用
  name: string;                       // 對到 SeasonalItem.name；同名的兩筆共用一份
  photos: GuidePhoto[];               // 0～2 張，有照片時第一張一定是 market；目前不顯示，等每樣都有照片才一起顯示
  about: string;                      // 特色與口味
  season: string;                     // 這個季節特別在哪；一年有兩季的寫在一起
  pick: string;                       // 怎麼挑
  store: string;                      // 怎麼放
  use: string;                        // 怎麼用
  makes: string[];                    // 可以做成：2～6 個名字，每個最多 10 字
  references: string[];               // 寫介紹時查的資料網址，只留在字典檔給人查證，不匯入
}

interface GuidePhoto {
  file: string;                       // 'mustard-greens-market.webp'
  kind: 'market' | 'field';           // 市場上的樣子｜田裡或產地的樣子
  alt: string;                        // 給讀屏的描述
  credit: string;                     // 作者
  license: 'CC0' | 'PD' | 'CC BY' | 'CC BY-SA' | 'OGDL' | 'own';   // OGDL：政府資料開放授權；own：自己或朋友拍的
  licenseUrl?: string;                // own 以外都要有
  sourceUrl?: string;                 // 原始頁面；own 以外都要有
}
```

- 介紹和 `TaiwanCalendar` 分開存，一樣食材一列：內頁只讀那個月的十來列，寫草稿的 AI 也不會收到用不到的長文。

- 當季食材一樣一筆、標月份，不是每個月各列一份：同一句說明只寫一次、審一次。不同季節的產地或好吃的地方不同時（冬天平地的高麗菜、夏天高山的高麗菜），可以寫成同名的兩筆，月份不能重疊。

---

## 只在後端的資料

前端讀不到，或只能透過資料庫函式讀自己的那一部分。

### 帳號、邀請與設定

```ts
interface Entitlement {               // 方案；前端唯讀自己的。目前全部使用者視為 free，後台不顯示也不能改
  userId: string;
  plan: 'free' | 'plus';
  validUntil?: Instant;
  fairUseOverride?: { dailyUsd?: number; monthlyUsd?: number };   // 管理員個別調整時才有值
}

interface UserProfile {               // 帳號狀態
  userId: string;
  role: 'user' | 'system_admin';
  status: 'active' | 'suspended';     // suspended：停用，無法登入，資料保留
  aiPaused: boolean;                  // 只暫停這個人的 AI 背景整理，其他功能照常
  inviteId?: string;                  // 經由哪一筆邀請註冊
  createdAt: Instant;
  lastActiveAt?: Instant;
}

interface Invite {
  id: string;
  note?: string;                      // 管理員發的才有
  plan: 'free' | 'plus';              // 使用者發的邀請固定 'free'
  token: string;                      // 存連結本身，只有發的人讀得到（04 ADR-14）；accepted 或 revoked 後清掉
  status: 'pending' | 'accepted' | 'revoked';   // 過期由 expiresAt 判斷，不存
  invitedBy: string;                  // 產生邀請的人（管理員或使用者）
  countsTowardQuota: boolean;         // 使用者發的為 true；管理員在後台發的為 false
  befriendInviter: boolean;           // 預設 true：註冊完和邀請者成為好友
  expiresAt: Instant;                 // 14 天後
  installCode?: { codeHash: string; expiresAt: Instant };   // iPhone 先安裝時用的 6 碼邀請碼（1 小時）；錯誤次數記在 invite_code_attempts
  acceptedAt?: Instant;
  acceptedUserId?: string;
  createdAt: Instant;
}
// 不綁 email：誰拿到連結都能用 Google 註冊（見 04 ADR-14）。
// 名額：invitedBy 的 countsTowardQuota 邀請裡，accepted 加上 pending 且沒過期的，不能超過 AppConfig.inviteQuota。

interface WaitlistEntry {
  id: string;
  email: string;
  message?: string;
  status: 'waiting' | 'invited' | 'dismissed';
  createdAt: Instant;
}

interface AppConfig {                 // 人數上限與邀請名額在後台的「朋友」頁改；AI 總開關、每月預算、Console 硬上限、復原天數在「系統 → 設定」改；其他用 migration 改
  registrationMode: 'invite_only' | 'waitlist' | 'open';
  maxUsers: number;                   // 已註冊＋還沒過期的待接受邀請，預設 30
  inviteQuota: number;                // 每人的邀請名額，預設 10
  softDeleteRetentionDays: number;    // 最近刪除保留幾天，預設 30
  draftRetentionDays: number;         // 草稿幾天沒修改就自動刪除，30
  draftExpiryNotBefore: Instant;      // 這個時間之前不刪草稿；功能上線時設成 14 天後，讓已經有的舊草稿也有時間處理；後台不能改
  maxPhotosPerCook: number;           // 10
  textLimits: {                       // 資料庫與 API 都檢查
    title: number;                    // 菜名 40
    subtitle: number;                 // 副標題 20
    body: number;                     // 做法和心得 3,000
    wishNote: number;                 // 想做的備註 500
    wishShareText: number;            // 想做的動態的話 500
    wishCollectionName: number;       // 想做的清單名稱 20
    comment: number;                  // 500
    bio: number;                      // 100
    versionLabel: number;             // 20
    photoCaption: number;             // 20
  };
  notificationMergeMinutes: number;   // 留言通知的合併時間，預設 10
  reactionPushDelayMinutes: number;   // 反應通知延遲幾分鐘再推播，預設 1（1–60）
  commonChangeMinUsers: number;       // 「大家常改的地方」至少幾個人，預設 3
  perfSampleRate: number;             // 載入與操作速度收多少，0–1，預設 1（全收）
  errorsSeenAt: Instant | null;       // 管理員最後一次打開後台的錯誤紀錄；之前的嚴重錯誤不再算成現在的狀況
  aiEnabled: boolean;                 // AI 總開關；關閉時背景整理暫停排隊
  aiMonthlyBudgetUsd: number;         // 預設 18
  aiBudgetAlertRatio: number;         // 提醒門檻，預設 0.8
  aiProtection: {                     // 用量保護；pg_jsonschema 檢查。各數值的意思見 03〈用量保護〉
    schemaVersion: 1;
    perMinute: number;                // 沒有作用：AI 只在背景執行，只看 perHour
    perHour: number;
    fairUse: Record<'free' | 'plus', { dailyUsd: number; monthlyUsd: number }>;
    anomaly: {
      rateBlockAlerts: number;        // 沒有作用：背景工作不會被速率擋下，只會延後
      repeatedInputCount: number;
      oversizedStreak: number;
      oversizedRatio: number;
      burstCalls: number;             // burst* 沒有作用：背景工作沒有裝置可以分辨
      burstDevices: number;
      burstWindowMinutes: number;
    };
    consoleHardCapUsd: number;        // Claude Console 設的硬上限，只用來在後台對照
  };
}
```

### AI 與背景工作

```ts
interface BackgroundJob {             // 背景任務佇列
  id: string;
  kind: 'organize_cook' | 'compare_versions' | 'storage_cleanup' | 'push' | 'seasonal_calendar' | 'seasonal_draft' | 'dish_review';   // organize_cook：認出一道菜＋整理差異；dish_review：每月檢討字典；compare_versions：比較兩個版本（階段三）；見 03。push 在階段四
  dedupeKey: string;                  // 同一種任務、同一個鍵，排隊或執行中只有一筆（organize_cook 用紀錄的 ID；compare_versions 用比較的 ID）
  payload: unknown;                   // 例 { cookId }；不放內容
  requestedBy?: string;               // AI 用量算在誰身上；帳號刪除後為空
  status: 'pending' | 'running' | 'done' | 'dead';
  attempts: number;                   // 失敗時退避重試（2、4、8、16 分鐘），最多 maxAttempts 次
  maxAttempts: number;                // 5
  runAfter: Instant;                  // 預算用完時延到下個月初
  lockedAt?: Instant;                 // 超過 10 分鐘沒回報視為中斷
  lastError?: string;                 // 只存錯誤代號
  createdAt: Instant;
  updatedAt: Instant;
}

interface VersionSuggestedName {      // AI 認不出一道菜時給的通用菜名；一個版本一筆，只在後端
  versionId: string;
  name: string;                       // 10 字以內
}
// 使用者（包含本人）讀不到。用途有兩個：字典審查分組；查字典，完全等於一道菜的名稱或別名就當成那一道（dishMatchedBy = 'ai'），
// 字典更新時也再查一次。「也想做」「做過」不看它。
// 版本還沒有一道菜時，背景整理每次寫入最新的一個，這次沒有就刪掉；版本之後有了一道菜，匯總不再看它

interface VersionDishObjection {      // 菜名結尾對到一道菜、AI 卻認為是另一道；一個版本一筆，只在後端
  versionId: string;
  dishId: string;                     // AI 不同意的那一道；版本之後對到別道時，這一筆就不算數
  name: string;                       // AI 覺得的通用菜名，10 字以內
}
// 背景整理每次寫入最新的一個，這次同意了、或沒給名稱就刪掉；後台修正或維持之後也刪掉

interface UnmatchedDishName {         // 後台「字典審查」：紀錄與想做裡沒對到字典的菜名
  nameNormalized: string;             // 通用菜名，沒有就用原本的菜名；去空白、全半形統一後；唯一
  suggestedName?: string;             // 這一組有 AI 給的通用菜名時才有；只有一個人寫過的，後台只看得到這個
  userCount: number;                  // 幾個不同的人寫過
  suggestedDishId?: string;           // AI 覺得最接近的一道菜
  status: 'open' | 'added' | 'ignored';
  firstSeenAt: Instant;
  lastSeenAt: Instant;
}
// 只有一個人寫過的，後台只列 AI 給的通用菜名、不顯示原文，沒有通用菜名的不列；人數只用來排序，人數與時間都不回傳，避免從菜名看出某個人的生活

interface DishNameSuggestion {        // 每月檢討的建議；一個菜名一筆，只在後端
  nameKey: string;                    // UnmatchedDishName 的鍵；菜名不在匯總裡了（對到字典、紀錄刪了）就跟著刪
  kind: 'alias' | 'new_dish' | 'too_broad' | 'not_dish';
  dishId?: string;                    // 只有 alias：補到哪一道
  newName?: string;                   // 只有 new_dish：10 字以內
  reason: string;                     // AI 給的理由，60 字以內
  issue?: 'invalid' | 'taken' | 'conflict' | 'broad';   // 沒通過程式檢查的原因（見 03）
  issueDishId?: string;               // 只有 taken：說法已經是哪一道的
  model: string;
  createdAt: Instant;
}
// 和匯總分開存，每天重新匯總才不會蓋掉。dishId 或 issueDishId 那道菜淘汰了、newName 已經在字典裡（taken 除外）時不算數，下次重新檢討

interface AiUsageRecord {             // 每次呼叫 AI 一筆；保留 13 個月，之後只留 AiSpendMonthly
  id: string;
  userId?: string;                    // 沒有＝不是為哪一個人做的（時節卡、每月檢討字典），只算進全站的累計
  task: string;                       // 'organize_cook' | 'compare_versions' | 'seasonal_card' | 'dish_review'（見 03）
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  inputHash?: string;                 // 只用來比對重複；不存內容
  inputRatio?: number;
  estimatedCostUsd: number;
  latencyMs: number;
  ok: boolean;
  createdAt: Instant;
}

interface AiSpendMonthly {            // 本月累計，每次呼叫時原子更新
  month: string;                      // 'YYYY-MM'
  scope: 'global' | 'user';
  userId?: string;
  totalUsd: number;
  callCount: number;
  updatedAt: Instant;
}

interface RateCounter {               // 速率限制的計數；過期的由維護排程刪除
  userId: string;
  scope: 'ai_jobs' | 'link';          // ai_jobs：排進 AI 整理的次數（見 03〈用量保護〉）；link：解析參考連結的次數
  window: 'minute' | 'hour';
  windowStart: Instant;
  count: number;
  blocked: number;
}

interface AiUsageAlert {              // 後台的異常使用清單
  id: string;
  userId?: string;                    // budget_* 是全站提醒，為空
  kind: 'rate_limited' | 'fair_use_daily' | 'fair_use_monthly' | 'repeated_input' | 'oversized_input' | 'multi_device_burst' | 'budget_80' | 'budget_100';
  detail?: object;                    // 只有數字，不含輸入內容
  createdAt: Instant;
  resolvedAt?: Instant;
  resolvedBy?: string;
  resolution?: 'ok' | 'override_raised' | 'ai_paused';
}
```

### CalendarDay — 每天的日曆（試用期）

```ts
interface CalendarDay {
  date: string;                       // 主鍵，'YYYY-MM-DD'，台灣的日期
  solarTerm?: string;                 // 這天交節的節氣
  solarTermAt?: string;               // 交節的時刻 'HH:mm'（台灣時間）
  lunarMonth: number;                 // 農曆
  lunarDay: number;
  lunarLeap: boolean;                 // 閏月
  dayOff?: boolean;                   // 政府機關放假；人事行政總處還沒公布的年份是空的
  note?: string;                      // 人事行政總處的備註：春節、補假、調整上班
}
```

- 背景工作每月重抓氣象署的日曆資料與人事行政總處的辦公日曆，有的年份整年覆寫（辦公日曆年中才公布明年，公布後也可能修正）。只收氣象署有發布節氣的年份；這次沒有放假資料的日子保留原本的，資料集頁面拿掉舊年份時不會清掉。
- App 讀不到這張表，只經 `seasonal_card_page` 讀那個月的日子；連假（連續 3 天以上放假）在查詢時算，不存。

### 營運、事件與錯誤

```ts
interface AdminAuditLog {             // 只能新增，不能修改或刪除
  id: string;
  adminUserId: string;
  action: string;                     // 'invite.send' | 'invite.revoke' | 'user.suspend' | 'user.ai_pause' | 'config.update' | 'dish.review' | 'share.takedown' | ...
  targetType?: string;
  targetId?: string;
  detail?: unknown;
  createdAt: Instant;
}

interface Feedback {                  // 回報問題／給建議（階段二）；只經 submit_feedback 與 admin_* 讀寫
  id: string;                         // 手機產生（UUID v7），截圖的路徑用它
  userId: string;                     // 帳號刪除時連動刪除
  kind: 'bug' | 'idea';               // 有問題／給建議
  message: string;                    // 1–1,000 字
  screenshotCount: number;            // 0–3；檔案在私有 bucket `feedback` 的 users/{userId}/{id}/{1..3}.webp
  appVersion: string;
  platform: 'ios' | 'android' | 'desktop';
  installed: boolean;
  status: 'new' | 'done';
  reply?: string;                     // 標成已處理時管理員寫的一句話（最多 300 字）；有值才通知對方
  handledAt?: Instant;                // 標成已處理的時間；截圖在這之後 30 天刪除
  screenshotsDeletedAt?: Instant;     // 截圖已經刪掉（後台不再顯示）
  createdAt: Instant;
}

interface Announcement {              // 全站公告（階段三）
  id: string;
  message: string;
  startsAt: Instant;
  endsAt: Instant;
}

interface ProductEvent {              // 產品事件，事件清單見 14
  id: string;
  analyticsId: string;                // 不是使用者 ID；對照表只有後端讀得到，刪帳號時刪掉對照就等於匿名化
  sessionId: string;                  // 一次打開 App（30 分鐘內算同一次）
  name: string;                       // 「區域.動作」，只能用 14 的事件清單
  screen?: string;
  props?: Record<string, string | number | boolean>;   // 白名單內的列舉、整數、布林，帶 schemaVersion；不記任何內容與內容的 ID
  appVersion: string;
  platform: 'ios' | 'android' | 'desktop';
  installed: boolean;
  at: Instant;
}

interface PerfSample {                // 載入與操作速度，一次量測一筆，見 14 第三節；保留 90 天。沒有任何使用者或分析的代號
  id: string;                         // 手機產生；inp、cls 到離開才定案，用同一個 ID 更新成最後的值
  metric: 'app_ready' | 'nav' | 'lcp' | 'inp' | 'cls' | 'fcp' | 'ttfb' | 'screen_inp' | 'screen_cls';
  value: number;                      // 毫秒；cls、screen_cls 沒有單位
  rating: 'good' | 'fair' | 'poor';   // 資料庫算，不信任手機送來的
  screen: string;
  source: 'cold' | 'nav' | 'foreground' | 'bfcache';
  waitMs?: number;                    // 等資料；這三欄只有 app_ready、nav 有
  paintMs?: number;                   // 畫畫面
  cached?: boolean;                   // 按下時資料已經在手機上
  appVersion: string;
  buildId: string;                    // git commit；本機開發是空字串
  platform: 'ios' | 'android' | 'desktop';
  installed: boolean;
  network?: 'slow-2g' | '2g' | '3g' | '4g';
  createdAt: Instant;
}

interface PerfDaily {                 // 每天匯總（台灣日曆），長期保留；百分位數不能再平均，只拿來看趨勢
  day: string;
  buildId: string;
  screen: string;
  platform: string;
  metric: string;
  sampleCount: number;
  p50: number;
  p75: number;
  p95: number;
}

interface AnalyticsIdentity {
  userId: string;
  analyticsId: string;
  createdAt: Instant;
}

interface ProductMetricMonthly {      // 每月匯總；長期保留
  month: string;
  metric: string;
  segment?: string;                   // 依平台等分人的分組少於 5 人不產生；看事件屬性的分段（step:…、enabled:true、result:done）是全站次數
  value: number;
  sampleSize: number;
}

interface PushSubscription {          // 推播訂閱，每台裝置一筆；手機只讀得到 id、平台與建立時間，金鑰只有 push 函式讀得到
  id: string;
  userId: string;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  platform: 'ios' | 'android' | 'desktop';
  sessionId?: string;                 // 最後一次寫入訂閱時的登入；那次登入不在了就不送。沒有值（舊訂閱）：帳號有任何登入就送
  createdAt: Instant;
  lastSuccessAt?: Instant;
  failureCount: number;               // 端點失效（404、410）就刪除；其他失敗連續 5 次也刪除
}

interface ErrorLog {                  // 錯誤紀錄（ADR-21）；保留 90 天
  id: string;
  source: 'client' | 'edge_function' | 'cron' | 'backup';
  kind: string;
  location: string;
  severity: 'info' | 'warning' | 'critical';
  appVersion?: string;                // 手機端是「版本＋build id」，例 0.0.0+abc1234（上限 32 字元）
  platform?: 'ios' | 'android' | 'desktop';
  analyticsId?: string;
  count: number;                      // 同一種錯誤一小時內只記一筆、累加次數
  firstAt: Instant;
  lastAt: Instant;
}

interface FeatureFlag {
  key: string;
  enabledForAll: boolean;
  enabledUserIds: string[];
}

interface ContentReport {             // 檢舉（公開上線前才做）
  id: string;
  reporterId: string;
  postId: string;
  reason: 'inappropriate' | 'harassment' | 'spam' | 'other';
  note?: string;
  status: 'open' | 'taken_down' | 'dismissed';
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt: Instant;
  resolvedAt?: Instant;
}
```

---

## 可見範圍

規則見 [02 I 節](02-features.md#i-好友可見範圍與安全)；RLS 與判斷函式見 16。資料上怎麼判斷：

| 資料 | 誰看得到 |
|---|---|
| 一筆紀錄、它的照片、`CookDiff` | 作者；或者紀錄已發佈、`visibility = 'friends'`、沒有刪除，而且看的人是作者的朋友、場地主人（`venueUserId`）的朋友，或場地主人本人 |
| 分享出去的想做 | 作者與作者的朋友（菜名、動態的話、祖先；備註只有作者） |
| 留言、反應 | 看得到那則 `Post` 的人（時節卡沒有留言與反應） |
| 已發佈的時節卡 | 所有啟用中的使用者 |
| 族譜的節點 | 「有誰」對所有參與的人都看得到；名字與頭像只給二層內（朋友、朋友的朋友），更遠的是匿名節點；內容照上面第一列 |
| 版本之間的比較 | 兩個版本的主人，而且兩人還是好友（或同一個人）、沒有封鎖 |
| 草稿、沒分享的想做、想做的清單、下次試試、設定、通知 | 只有本人 |

- **封鎖優先於所有規則**：看的人和作者（或留言的人）之間有任何一方封鎖，就當作對方不存在：看不到紀錄、留言、反應，族譜裡顯示成匿名節點。
- 判斷都寫成 `SECURITY DEFINER` 的資料庫函式（是不是朋友、是不是朋友的朋友、有沒有封鎖），RLS 只呼叫它們；不靠前端隱藏。

## 完整性與穩定性規則

**唯一性與約束**

| 規則 | 約束 |
|------|------|
| 一個版本只有一顆星 | `versions.starred_cook_id` 只有一欄；觸發器檢查它指向這個版本的紀錄 |
| 另開的版本要有名字 | `branched_from_version_id IS NULL OR label IS NOT NULL`；`branched_from_version_id` 指向的版本本身沒有 `branched_from_version_id` |
| 接著做每筆最多一個、只在版本的第一筆 | `cook_sources (cook_id) WHERE kind = 'continue'` 唯一；發佈時檢查這筆是版本最早發佈的 |
| 同一個來源只記一次 | `cook_sources (cook_id, source_cook_id)`、`cook_sources (cook_id, ancestor_id)` 各自唯一 |
| 來源紀錄是別人的、而且比較早 | 觸發器：`source_cook_id` 的作者不是自己，`published_at` 早於這一筆 |
| 每種來源欄位對得上 | `CHECK`：continue、adopt 要有 `source_cook_id`；ancestor 要有 `ancestor_id` |
| 同一個祖先只有一筆 | `ancestors (key)` |
| 想做的清單不同名 | `wish_collections (user_id, btrim(name)) WHERE deleted_at IS NULL` 唯一 |
| 一則想做在一個清單只放一次、兩邊是同一個人 | `wish_collection_items (collection_id, wish_id)` 主鍵；觸發器檢查清單與想做的主人都是 `user_id` |
| 一則動態對一個本體 | `posts.id` 等於紀錄或想做的 ID；只由資料庫函式建立 |
| 每人對每則動態，每種反應最多一個 | `reactions (user_id, post_id, kind)` |
| 每人對每則留言，每種反應最多一個 | `comment_reactions (user_id, comment_id, kind)` |
| 留言的回覆只有一層 | 觸發器：`parent_comment_id` 指向的留言本身沒有上層，且屬於同一則動態 |
| 同一個改動的下次試試只有一筆進行中 | `try_laters (user_id, source_cook_id, coalesce(change_key, '')) WHERE status = 'open' AND deleted_at IS NULL` |
| 兩個版本的比較只有一筆 | `version_comparisons (version_a_id, version_b_id)`，並檢查 `version_a_id < version_b_id` |
| 一組好友只有一筆 | `friendships (user_low_id, user_high_id)`，並檢查 `user_low_id < user_high_id` |
| 封鎖只有一筆 | `blocks (user_id, blocked_user_id)` |
| 照片的順序不重複 | `photos (owner_type, owner_id, sort_order)` 唯一，延到交易結束才檢查（換順序時兩張同時改） |

**欄位檢查**

- 使用者內容的長度依 `AppConfig.textLimits` 檢查，超過就拒絕並告訴使用者還差多少。
- 列舉值用 `text` 加 `CHECK`，不用 Postgres 的 `ENUM`。
- 發佈的紀錄要有菜名、版本、1–10 張照片：在 `publish_cook` 檢查。
- 草稿一律只有作者看得到：RLS 判斷 `status = 'draft'` 時只放行作者，不看 `visibility`。

**內嵌 JSON 的格式**

- `CookDiff.data`、`Photo.edit`、`UserSettings.notify`、`AppConfig.aiProtection` 等 `jsonb` 欄位，寫入時用 `pg_jsonschema` 檢查，並帶 `schemaVersion`。

**照片的存放路徑**（Storage 的存取權限依路徑前綴判斷）

| 照片 | 路徑 |
|------|------|
| 個人的（紀錄、大頭貼） | `users/{userId}/{photoId}.webp` |
| 公開分享頁的預覽圖（另一個私有 bucket `share-previews`） | `{userId}/{ogImageId}.jpg` |

每張紀錄的照片另有 `{photoId}_feed.webp`（1080px）與 `{photoId}_thumb.webp`（400px），放在同一個資料夾。

**時間與 ID**

- `createdAt`、`updatedAt`、`publishedAt` 由資料庫設定，不信任手機的時間；`cookedOn` 取自照片或使用者。
- ID 由手機產生（UUID v7），後端檢查格式；新增用「已經存在就略過」的寫法，網路不穩時重送也不會產生兩筆。

**同時修改**

- 修改只送有改的欄位（[04 ADR-02](04-architecture.md#adr-02雲端為唯一的資料來源不做離線)）。
- 補寫紀錄的文字時帶上讀取時的 `updatedAt`；不一致就不儲存，請使用者看過最新版再改（「這筆在別的地方改過了」）。

**刪除**

| 刪除的東西 | 怎麼處理 |
|-----------|---------|
| 草稿 | 直接真正刪除（不進最近刪除）：照片資料列一起刪，沒有其他紀錄的新版本也一起刪。`AppConfig.draftRetentionDays`（30 天）沒修改的草稿由每日排程自動刪除，刪法相同；從 `updatedAt` 算，但不早於 `AppConfig.draftExpiryNotBefore` |
| 紀錄 | 軟刪除，`AppConfig.softDeleteRetentionDays`（預設 30 天）內可以從「最近刪除」復原；期間 `Post` 一起隱藏，族譜裡顯示「已刪除的紀錄」。到期後：**沒有人參考**（沒有別人的 `CookSource`、`Wish`、`TryLater` 指向它）就整筆刪除，連同照片、`Post`、留言、反應、`CookDiff`；**有人參考**就留下墓碑：清掉菜名、內容、照片、留言與反應，填上 `purgedAt`，保留 `id`、版本與血緣，族譜才不會斷 |
| 版本 | 不能單獨刪除；最後一筆紀錄真正刪除時跟著刪除（墓碑也算還在） |
| 想做 | 軟刪除，保留期限同上；到期後連同 `Post`、留言、反應、在清單裡的關係刪除。軟刪除期間清單裡的關係保留（不顯示、不算數量），復原時回到原本的清單 |
| 想做的清單 | 軟刪除（只為了提示上的復原，不進最近刪除）；保留期限到了連同清單裡的關係真正刪除；裡面的想做不受影響 |
| 下次試試 | 直接刪除 |
| 留言 | 軟刪除；有回覆時顯示「這則留言已刪除」並保留回覆；隨紀錄或想做一起真正刪除 |
| 帳號 | 依 [04 安全與隱私](04-architecture.md#安全與隱私)：紀錄照上面的規則處理（有人參考的留墓碑、`userId` 改成空，族譜顯示「一位使用者」），內容不保留；想做、想做的清單、下次試試、反應、好友、封鎖、設定、身分、通知全部刪除；留言刪除，有回覆的留下「這則留言已刪除」；別人版本上的 `venueUserId` 改成空；分析 ID 的對照刪除 |
| 照片檔 | 草稿發佈成功後，手機刪掉換下來的檔案；每週再掃一次沒有對應資料列的孤兒檔案 |

**字典 ID 永遠不刪、不改名**

使用者的資料（`Version.dishId`、`Change.ingredientId` 等）會參照字典的 ID，所以：

- 字典的 ID 一旦發佈就不刪除、不改名。要合併或淘汰時標 `deprecated: true` 與 `replacedBy`，顯示與匯總時自動對應到新的 ID。
- 遇到字典裡找不到的 ID（例如舊版 App 寫入），當成「對應不到」處理，不讓畫面壞掉。
- 字典檔帶版本號；App 與後端可能暫時用不同版本，雙方都照上一條處理。

**排程維護**

通知超過 90 天刪除、30 天沒修改的草稿刪除、原始產品事件與 AI 用量明細 13 個月後刪除（只留月加總）、軟刪除到期後真正刪除或留墓碑、`DishChangeStat` 與 `UnmatchedDishName` 重新匯總、孤兒照片清理、`AiSpendMonthly` 每月對帳。全部用同一個每日排程執行，並在後台的錯誤紀錄頁顯示上次成功的時間。

## 索引設計（Postgres）

| 查詢 | 索引 |
|------|------|
| 我的菜 | `versions (user_id)`；分組依 `coalesce(dish_id, branched_from_version_id, id)` |
| 成長紀錄 | `cooks (version_id, cooked_on DESC) WHERE status = 'published' AND deleted_at IS NULL` |
| 草稿 | `cooks (user_id) WHERE status = 'draft'` |
| 一個人發佈的紀錄（自己的照片牆、朋友的紀錄往下載入） | `cooks (user_id, published_at DESC, id DESC) WHERE status = 'published' AND deleted_at IS NULL` |
| 想做清單 | `wishes (user_id, created_at DESC) WHERE deleted_at IS NULL` |
| 想做的清單、清單裡的想做 | `wish_collections (user_id, created_at)`；`wish_collection_items (collection_id, wish_id)` 主鍵、`wish_collection_items (wish_id)` |
| 朋友的動態 | `posts (author_id, published_at DESC)` 與 `posts (venue_user_id, published_at DESC)`，部分索引只含 `visibility = 'friends' AND deleted_at IS NULL`；先取好友清單，再用這兩個索引取。往下載入用上一頁最後一則的 `(published_at, id)` 當游標 |
| 是不是好友、有沒有封鎖（RLS 每次都要判斷） | `friendships (user_low_id, user_high_id)` 唯一、`friendships (user_high_id)`；`blocks (user_id, blocked_user_id)` 唯一、`blocks (blocked_user_id)` |
| 族譜：誰接著這一筆做 | `cook_sources (source_cook_id)`；往上往下都用遞迴查詢 |
| 看了同一支影片的人 | `cook_sources (ancestor_id)`、`wishes (ancestor_id)` |
| 一道菜的頁面 | `versions (dish_id)`、`posts (dish_id, published_at DESC)` |
| 下次發紀錄時該問的下次試試 | `try_laters (user_id, status)` |
| 看朋友的紀錄時找比較 | `version_comparisons (version_a_id)`、`version_comparisons (version_b_id)` |
| 一則動態的反應與留言 | `reactions (post_id)`、`comments (post_id, created_at) WHERE deleted_at IS NULL`、`comment_reactions (comment_id)` |
| 通知（鈴鐺的圓點） | `notifications (user_id, updated_at DESC)`；未讀數用 `WHERE read_at IS NULL` 的部分索引；合併時用 `(user_id, post_id, type) WHERE read_at IS NULL` |
| 搜尋一道菜 | `dishes` 的名稱與別名，加上看得到的紀錄的菜名；`pg_trgm` |
| 產品事件 | `product_events (at)`；量大時改成依月份分割資料表 |
| 載入與操作速度 | `perf_samples (created_at)` |

## 衍生欄位

為了查詢效率，下列欄位是由其他資料算出來後存下來的。規則：**不直接修改**；來源改變時重算；兩者不一致時以來源為準。**由資料庫函式計算**，不信任手機送來的值。

| 欄位 | 來源 | 何時重算 |
|------|------|---------|
| `Version.continuedFromCookId`、`venueUserId` | 版本第一筆紀錄的 `continue` 來源與它的作者 | 第一筆紀錄發佈時；來源作者刪除帳號時把 `venueUserId` 改成空 |
| `Version.dishId`（`dictionary`、`suffix`） | 菜名和字典的名稱或別名完全相同；或菜名的結尾、去掉括號與切段後對到 | 版本的第一筆紀錄發佈時；字典更新時重算（結果是空的時保留原本的） |
| `Version.dishId`（`ai`） | 背景整理認出來的，可以改掉 `suffix`；或版本還空著時，通用菜名和字典完全相同 | `organize_cook` 完成時；字典更新時（只看通用菜名，只補空的）；同一組另開的版本一起更新 |
| `Post` 的 `authorId`、`venueUserId`、`visibility`、`dishId`、`deletedAt` | 紀錄（與它的版本）或想做 | 本體或版本改變時，在同一個交易裡更新 |
| `Wish.dishId` | 來源紀錄的版本的 `dishId`；沒有來源紀錄（或來源版本還沒有）時照菜名比對字典 | 建立時；來源版本的 `dishId` 改變時；照菜名比對的，字典更新時重算（結果是空的時保留原本的） |
| `TryLater.dishId` | 來源紀錄的版本的 `dishId` | 建立時；來源版本的 `dishId` 改變時 |
| 同一道菜的比對（`private.match_items`：菜名的鍵值、菜名完全等於哪一道字典菜、追得到的每一個來源、有沒有來源） | 紀錄與想做的菜名；`CookSource`（`uses` 除外）、`Version.branchedFromVersionId`、`Cook.wishId`、`Wish` 的來源欄位 | 發佈時、想做建立時、菜名或來源改變時（觸發器），接在後面的紀錄與想做一起重算；字典更新時重算對到哪一道菜。草稿沒有 |
| `CookDiff` | 這筆紀錄與比較對象的菜名和文字 | 發佈時排隊；補寫文字或比較對象改變時標成 `stale` 再排隊 |
| `DishChangeStat` | 所有 `CookDiff` 的 `changes` | 每日排程 |
| `VersionComparison` | 兩個版本用來比的那兩筆紀錄的菜名和文字 | 新的版本有了 `dishId`、或和朋友有了同一道菜時建立並排隊；任一邊換了標星、發了新的一筆、補寫了比較用的那一筆時標成 `stale` 再排隊 |
| `UnmatchedDishName` | AI 也對不到字典的菜名 | 每日排程 |
| `AiSpendMonthly` | `AiUsageRecord` 的加總 | 每次 AI 呼叫時累加；每月對帳一次，不一致時以明細為準 |

不存、改成查詢時計算的：季節與「去年的這時候」（由 `cookedOn` 與台灣的日曆）、版本的第一筆、族譜（由 `CookSource` 遞迴查詢）、一起做出這道菜的人（由 `adopt` 來源的作者）、邀請是否過期（由 `expiresAt`）。

## 設計備註

- **一筆資訊只放一個地方**：暱稱只在 `UserIdentity`、照片的歸屬只記在 `Photo`、血緣只記在 `CookSource`、星星只記在 `Version`。`Post` 與版本上的場地是為了查詢速度算好存起來的，規則見〈衍生欄位〉。
- **不計次數**：沒有下廚次數、連續天數之類的欄位；`DishChangeStat.userCount` 只用來決定要不要顯示，不顯示數字給使用者。
- **AI 不看照片**：送給 AI 的只有菜名、文字與祖先的標題（見 03）。
- **只有台灣繁中、一份台灣的日曆**：目標使用者是台灣人，所以字典的名稱是一般字串、使用者的內容不記語言、季節與節日一律用台灣的日曆（住國外的人也是）。只有時區跟著人走。以後要支援其他語言或地區時：字典的名稱改成分語言存、加回語言與地區的設定；使用者的資料存的是字典代碼、季節是查詢時才算，所以舊資料不用搬。
- **資料庫結構的演進**：只用 Supabase migration 一套，TypeScript 型別由資料庫自動產生（見 [16](16-backend-implementation.md)）。正式邀請前結構改動不用和舊資料相容。

---

## 之後可以擴充與檢討

上線後依實際使用再看的事。類型：**擴充**＝之後可以加的功能；**優化**＝讓現有的更好；**檢討**＝回頭確認當初的決定還對不對。全部項目依時間整理在 [08 第四部分](08-open-items.md#四之後可以擴充優化或檢討)。

| 項目 | 類型 | 什麼時候看 | 怎麼判斷 |
|------|------|-----------|---------|
| 沒有網址的祖先 | 擴充 | 做家傳菜時（階段四） | `Ancestor.kind` 加 `book`、`restaurant`、`family`，`key` 改成可以為空；只有作者自己建立的祖先不和別人配在一起 |
| 發佈後改接到另一個版本 | 擴充 | 有人接錯版本時 | 只能改到自己同一組的版本；接著做的來源只在第一筆，改版本時要重新檢查 |
| 族譜的查詢速度 | 優化 | 紀錄到幾千筆、遞迴查詢變慢時（見 06 技術驗證） | 加存每筆紀錄的祖先路徑（materialized path）或另開一張祖先關係表 |
| 「大家常改的地方」的人數門檻 | 檢討 | 階段三上線後 | 3 人會不會太高（顯示不出東西）或太低（能反推是誰） |
| 動態的排序分數 | 擴充 | 階段二決定排序方式時 | 需要 AI 的分數時在 `Post` 加欄位，或另開一張表 |
| 一道菜的頁面上任選兩個版本比較 | 擴充 | 階段三上線後 | 先看「我的 vs 朋友的」比較有沒有人看；要做時改成使用者按了才算（要等），或只事先算朋友圈內的組合 |
| 其他語言或地區 | 擴充 | 目標使用者不只台灣人時 | 字典的名稱改成分語言存、加回語言與地區的設定、日曆改成依地區；舊資料不用搬（見〈設計備註〉） |
| `FeatureFlag.enabledUserIds` | 優化 | 開放註冊後 | 目前是陣列，人多了改成關聯表 |
