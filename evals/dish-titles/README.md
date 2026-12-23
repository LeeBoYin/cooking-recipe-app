# 菜名考題

考程式的菜名比對（`private.match_dish`、`private.match_dish_suffix`）。改比對規則或字典時用它看有沒有變好、有沒有改壞別的。用途見 [03 品質評估](../../docs/03-ai-design.md#品質評估)。

菜名全是自己編的，**不從正式資料庫取**。

## 怎麼跑

本機資料庫要先開，並匯入目前的字典。改了字典檔要重新匯入：

```bash
pnpm db:dict && supabase db query --file supabase/seeds/dictionaries.sql
```

```bash
pnpm eval:dishes --list
```

`--list` 列出每一題沒對的。CI 每個 PR 都跑（〈菜名考題〉那一步）。

## 檔案

| 檔案 | 說明 |
|------|------|
| `cases.json` | 考題。`kind` 種類、`title` 菜名、`dish` 最好的答案（字典 ID；`null`＝應該空著）、`accept` 也算對的答案 |
| `baseline.json` | 門檻：至少對幾題（`minRight`）、最多認錯幾題（`maxWrong`）。規則變好時跟著調緊；加考題時照新的結果改，並在 PR 說明原因 |

## 種類

| `kind` | 考什麼 |
|---|---|
| `noise` | 加了括號、次數、日期、表情符號 |
| `video` | 影片與文章的標題 |
| `side` | 「佐」「配」「加」：主體在前面 |
| `variant` | 前面加口味、做法、出處 |
| `colloquial` | 口語、簡稱、簡體、常見的別種寫法 |
| `foreign` | 英文、日文、韓文 |
| `trap` | 結尾會誤導、一次寫好幾道、其實不是那道菜 |
| `not_dish` | 不是菜名，應該空著 |
| `missing` | 字典沒有的菜，應該空著 |

答案可以商量的（「蛋包飯配味噌湯」）放進 `accept`。`null` 放進 `accept` 表示空著也可以，留給 AI 認。
